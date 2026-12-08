type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

export type Cdp = {
  evaluate(expression: string): Promise<unknown>;
  // Runs `functionDeclaration` with `this` bound to every live object of Object.prototype.
  callOnHeapObjects(functionDeclaration: string): Promise<unknown>;
  close(): void;
};

const CALL_TIMEOUT_MS = 60_000;

export async function pageSocketUrl(port: number): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(2000) });
  const targets = (await response.json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[];
  const page = targets.find((t) => t.type === "page" && /xpui/.test(t.url));
  if (!page?.webSocketDebuggerUrl) throw new Error(`Port ${port} is open but has no Spotify page target`);
  return page.webSocketDebuggerUrl;
}

export async function connect(url: string): Promise<Cdp> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("Could not open the debug connection to Spotify"));
  });

  let nextId = 0;
  const pending = new Map<number, Pending>();
  const failAll = (error: Error) => {
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    if (message.error) call.reject(new Error(message.error.message));
    else call.resolve(message.result);
  };
  ws.onclose = () => failAll(new Error("The debug connection to Spotify closed"));

  const send = (method: string, params: object) =>
    new Promise<any>((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Spotify did not answer ${method}`));
      }, CALL_TIMEOUT_MS);
      pending.set(id, {
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const value = (result: any) => {
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result?.value;
  };

  return {
    async evaluate(expression) {
      return value(await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }));
    },
    async callOnHeapObjects(functionDeclaration) {
      const proto = await send("Runtime.evaluate", { expression: "Object.prototype" });
      const all = await send("Runtime.queryObjects", { prototypeObjectId: proto.result.objectId });
      return value(
        await send("Runtime.callFunctionOn", {
          objectId: all.objects.objectId,
          functionDeclaration,
          returnByValue: true,
          awaitPromise: true,
        }),
      );
    },
    close() {
      ws.onclose = null;
      failAll(new Error("The debug connection to Spotify was closed"));
      ws.close();
    },
  };
}
