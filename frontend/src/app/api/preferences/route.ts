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
      limiter: Ratelimit.slidingWindow(30, "1 m"), // 30 requests per minute
      prefix: "ru_preferences:min",
    });
    ratelimitPerDay = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(100, "1 d"), // 100 per day
      prefix: "ru_preferences:day",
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

interface PreferenceResponse {
  deviceId: string;
  question: string;
  response: 'yes' | 'no';
  timestamp: string;
}

// POST - Submit preference response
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

    const { deviceId, question, response } = await request.json();

    if (!deviceId || !question || !response) {
      return NextResponse.json(
        { success: false, message: 'Missing required fields' },
        { status: 400 }
      );
    }

    if (response !== 'yes' && response !== 'no') {
      return NextResponse.json(
        { success: false, message: 'Response must be yes or no' },
        { status: 400 }
      );
    }

    const preferenceData: PreferenceResponse = {
      deviceId,
      question,
      response,
      timestamp: new Date().toISOString(),
    };

    // Store in Redis with key: preference_responses:{question_id}
    const questionId = question.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const key = `preference_responses:${questionId}`;
    
    // Get existing responses
    const existing = await redis.get<PreferenceResponse[]>(key) || [];
    
    // Check if this device already responded
    const deviceIndex = existing.findIndex(r => r.deviceId === deviceId);
    
    if (deviceIndex >= 0) {
      // Update existing response
      existing[deviceIndex] = preferenceData;
    } else {
      // Add new response
      existing.push(preferenceData);
    }
    
    await redis.set(key, existing);

    return NextResponse.json({ 
      success: true, 
      message: 'Preference recorded',
      data: preferenceData 
    });
  } catch (error: any) {
    console.error('Preference submission error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to record preference', error: error.message },
      { status: 500 }
    );
  }
}

// GET - Get preference responses (admin only)
export async function GET(request: NextRequest) {
  try {
    // Rate limiting for GET requests too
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
    const question = searchParams.get('question');

    if (!question) {
      return NextResponse.json(
        { success: false, message: 'Question parameter required' },
        { status: 400 }
      );
    }

    const questionId = question.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const key = `preference_responses:${questionId}`;
    
    const responses = await redis.get<PreferenceResponse[]>(key) || [];
    
    // Calculate stats
    const yesCount = responses.filter(r => r.response === 'yes').length;
    const noCount = responses.filter(r => r.response === 'no').length;
    const total = responses.length;

    return NextResponse.json({ 
      success: true,
      question,
      total,
      yesCount,
      noCount,
      yesPercentage: total > 0 ? Math.round((yesCount / total) * 100) : 0,
      noPercentage: total > 0 ? Math.round((noCount / total) * 100) : 0,
      responses 
    });
  } catch (error: any) {
    console.error('Get preferences error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to get preferences', error: error.message },
      { status: 500 }
    );
  }
}
