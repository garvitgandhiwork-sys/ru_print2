import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// List of allowed origins
const ALLOWED_ORIGINS = [
  'https://ru-print.vercel.app',
  'https://ruprint2-git-main-hellog.vercel.app',
  'https://ruprint2-7plyx73iq-hellog.vercel.app',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
];

export function middleware(request: NextRequest) {
  // Only apply to API routes
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const origin = request.headers.get('origin') ?? '';
    const referer = request.headers.get('referer') ?? '';
    
    // Check if request is from allowed origin
    const originOk = ALLOWED_ORIGINS.some(o => origin.startsWith(o));
    const refererOk = ALLOWED_ORIGINS.some(o => referer.startsWith(o));
    
    // Block requests that don't come from allowed origins
    if (!originOk && !refererOk && origin !== '') {
      console.log(`Blocked request from unauthorized origin: ${origin || referer}`);
      return NextResponse.json(
        { error: 'Forbidden - Unauthorized origin' },
        { status: 403 }
      );
    }

    // Add security headers
    const response = NextResponse.next();
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('X-Frame-Options', 'DENY');
    response.headers.set('X-XSS-Protection', '1; mode=block');
    
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: '/api/:path*',
};
