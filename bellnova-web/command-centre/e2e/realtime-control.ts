import type { Page, WebSocketRoute } from '@playwright/test';

/**
 * Lets a test cut and restore the browser's real-time (WebSocket) connection to the backend, to prove
 * the screen shows a warning, falls back to polling, and recovers. Call BEFORE the page connects.
 */
export async function controlRealtime(page: Page) {
  const open: WebSocketRoute[] = [];
  let blocked = false;
  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    if (blocked) {
      void ws.close();
      return;
    }
    ws.connectToServer();
    open.push(ws);
  });
  return {
    /** Closes the live connection and refuses reconnects until `restore()`. */
    drop() {
      blocked = true;
      for (const ws of open.splice(0)) void ws.close();
    },
    restore() {
      blocked = false;
    },
  };
}
