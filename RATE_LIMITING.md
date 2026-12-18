# Rate Limiting Implementation

## Summary
Comprehensive rate limiting has been added to all API routes to prevent CDN quota exhaustion from abuse or excessive requests.

## Changes Made

### 1. **Middleware Security** (`src/middleware.ts`)
- Blocks requests from unauthorized origins
- Only allows requests from:
  - `https://ru-print.vercel.app`
  - `https://ruprint2-git-main-hellog.vercel.app`
  - Localhost (for development)
- Adds security headers:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `X-XSS-Protection: 1; mode=block`

### 2. **Rate Limits by Endpoint**

#### `/api/feedback` (Already had rate limiting)
- **Per Minute**: 100 requests
- **Per Day**: 20 requests per IP
- Uses Upstash Redis for distributed rate limiting

#### `/api/preferences` (NEW)
- **Per Minute**: 30 requests per IP
- **Per Day**: 100 requests per IP
- Applied to both GET and POST methods

#### `/api/suggestions` (NEW)
- **Per Minute**: 20 requests per IP
- **Per Day**: 50 requests per IP
- Applied to both GET and POST methods

### 3. **Implementation Details**

All rate limiters use:
- **Upstash Redis** for distributed storage (works across serverless functions)
- **Sliding Window** algorithm for smooth rate limiting
- **IP-based tracking** (from `x-forwarded-for`, `x-real-ip` headers)
- **Lazy initialization** (safe for serverless cold starts)

### 4. **Error Responses**

When rate limit is exceeded:
```json
{
  "success": false,
  "message": "Too many requests. Please try again later.",
  "status": 429
}
```

When origin is blocked:
```json
{
  "error": "Forbidden - Unauthorized origin",
  "status": 403
}
```

## Benefits

1. **Prevents CDN quota exhaustion** - Limits requests per IP
2. **Blocks bot attacks** - Origin validation in middleware
3. **Fair usage** - Per-day limits prevent single user from monopolizing resources
4. **Distributed** - Works across all Vercel edge functions
5. **User-friendly** - Clear error messages when limits exceeded

## Monitoring

To monitor rate limiting:
1. Check Upstash Redis dashboard for key patterns:
   - `ru_mess:min:*` - Feedback per-minute limits
   - `ru_mess:day:*` - Feedback per-day limits
   - `ru_preferences:min:*` - Preferences per-minute
   - `ru_suggestions:min:*` - Suggestions per-minute

2. Check Vercel logs for blocked origins

## Configuration

To adjust rate limits, modify the `Ratelimit.slidingWindow()` parameters in:
- `/api/feedback/route.ts`
- `/api/preferences/route.ts`
- `/api/suggestions/route.ts`

Example:
```typescript
Ratelimit.slidingWindow(100, "1 m") // 100 requests per minute
Ratelimit.slidingWindow(20, "1 d")  // 20 requests per day
```

## Testing

To test rate limiting:
```bash
# Test feedback endpoint
for i in {1..25}; do curl -X POST https://your-domain.vercel.app/api/preferences -H "Content-Type: application/json" -d '{"deviceId":"test","question":"test","response":"yes"}'; done

# Should see 429 error after limit reached
```
