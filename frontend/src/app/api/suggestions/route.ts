import { NextRequest, NextResponse } from 'next/server';
import { Redis } from '@upstash/redis';
import { Ratelimit } from "@upstash/ratelimit";

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

// Rate limiters
let ratelimitPerMin: Ratelimit | null = null;
let ratelimitPerDay: Ratelimit | null = null;

function getRatelimiters() {
  if (!ratelimitPerMin) {
    ratelimitPerMin = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(20, "1 m"), // 20 requests per minute
      prefix: "ru_suggestions:min",
    });
    ratelimitPerDay = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(50, "1 d"), // 50 per day
      prefix: "ru_suggestions:day",
    });
  }
  return { ratelimitPerMin: ratelimitPerMin!, ratelimitPerDay: ratelimitPerDay! };
}

function getClientIP(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown"
  );
}

const VALID_MEAL_TYPES = ['breakfast', 'lunch', 'snacks', 'dinner'] as const;
type MealType = typeof VALID_MEAL_TYPES[number];

interface SuggestionEntry {
  dishes: string[];
  deviceId: string;
  timestamp: string;
}

function isValidMealType(value: string): value is MealType {
  return (VALID_MEAL_TYPES as readonly string[]).includes(value);
}

export async function POST(request: NextRequest) {
  try {
    // Rate limiting
    const ip = getClientIP(request);
    const { ratelimitPerMin, ratelimitPerDay } = getRatelimiters();
    const [minResult, dayResult] = await Promise.all([
      ratelimitPerMin.limit(ip),
      ratelimitPerDay.limit(ip),
    ]);
    
    if (!minResult.success || !dayResult.success) {
      return NextResponse.json(
        { success: false, message: 'Too many requests. Please try again later.' },
        { status: 429 }
      );
    }

    const body = await request.json() as { mealType?: string; dishes?: string[]; deviceId?: string };
    const { mealType, dishes, deviceId } = body;

    if (!mealType || !isValidMealType(mealType)) {
      return NextResponse.json(
        { success: false, message: 'Invalid or missing mealType' },
        { status: 400 }
      );
    }

    if (!deviceId || typeof deviceId !== 'string' || !deviceId.trim()) {
      return NextResponse.json(
        { success: false, message: 'Missing deviceId' },
        { status: 400 }
      );
    }

    if (!Array.isArray(dishes)) {
      return NextResponse.json(
        { success: false, message: 'dishes must be an array' },
        { status: 400 }
      );
    }

    const filteredDishes = dishes
      .filter((d): d is string => typeof d === 'string')
      .map(d => d.trim())
      .filter(d => d.length > 0);

    if (filteredDishes.length === 0) {
      return NextResponse.json(
        { success: false, message: 'At least one dish is required' },
        { status: 400 }
      );
    }

    const entry: SuggestionEntry = {
      dishes: filteredDishes,
      deviceId: deviceId.trim(),
      timestamp: new Date().toISOString(),
    };

    await redis.lpush('suggestions:' + mealType, JSON.stringify(entry));

    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json(
      { success: false, message },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    // Rate limiting for GET requests
    const ip = getClientIP(request);
    const { ratelimitPerMin } = getRatelimiters();
    const minResult = await ratelimitPerMin.limit(ip);
    
    if (!minResult.success) {
      return NextResponse.json(
        { success: false, message: 'Too many requests. Please try again later.' },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(request.url);
    const mealType = searchParams.get('mealType');

    if (!mealType || !isValidMealType(mealType)) {
      return NextResponse.json(
        { success: false, message: 'Invalid or missing mealType query parameter' },
        { status: 400 }
      );
    }

    const raw = await redis.lrange('suggestions:' + mealType, 0, -1);
    const suggestions: SuggestionEntry[] = raw.map(item =>
      typeof item === 'string' ? JSON.parse(item) : item
    );

    return NextResponse.json({ success: true, suggestions });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json(
      { success: false, message },
      { status: 500 }
    );
  }
}
