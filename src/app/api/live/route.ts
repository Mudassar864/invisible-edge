import { NextRequest, NextResponse } from 'next/server';
import { isInstrumentId, isTimeframeId, TIMEFRAME_SECONDS } from '@/config/instruments';
import {
  addSubscriber,
  getCandlesWithOptionalSync,
  LiveSubscriber,
  removeSubscriber,
} from '@/lib/server/liveHub';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const instrument = (searchParams.get('instrument') || 'xauusd').toLowerCase();
  const timeframe = (searchParams.get('timeframe') || 'm1').toLowerCase();
  if (!isInstrumentId(instrument)) {
    return NextResponse.json({ error: `Unknown instrument "${instrument}"` }, { status: 400 });
  }
  if (!isTimeframeId(timeframe)) {
    return NextResponse.json({ error: `Unsupported timeframe "${timeframe}"` }, { status: 400 });
  }
  const bucketSec = TIMEFRAME_SECONDS[timeframe];

  let initialCandle = null;
  if (timeframe !== 'm1') {
    try {
      const initial = await getCandlesWithOptionalSync(instrument, timeframe, 1, false);
      initialCandle = initial.candles[0] ? { ...initial.candles[0] } : null;
    } catch (err) {
      console.error(`[api/live] initial candle for ${instrument} ${timeframe}:`, err);
    }
  }
  if (req.signal.aborted) return new Response(null, { status: 499 });

  const encoder = new TextEncoder();
  let subscriber: LiveSubscriber | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (subscriber) removeSubscriber(instrument, subscriber);
  };

  const stream = new ReadableStream({
    async start(controller) {
      subscriber = {
        timeframe,
        bucketSec,
        activeCandle: initialCandle,
        send(payload: unknown) {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          } catch {
            cleanup();
          }
        },
      };

      req.signal.addEventListener('abort', () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });

      try {
        // Tell EventSource to wait 3s before reconnecting after a drop
        controller.enqueue(encoder.encode('retry: 3000\n\n'));
        await addSubscriber(instrument, subscriber);
        // The client may have disconnected while the hub was starting
        if (closed || req.signal.aborted) cleanup();
      } catch (err) {
        console.error(`[api/live] failed to start hub for ${instrument}:`, err);
        subscriber.send({ type: 'error', message: 'Live feed unavailable' });
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
