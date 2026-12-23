import http from "node:http";
import type { AddressInfo } from "node:net";

/** A stand-in for the Claude API that streams scripted replies, so the real SDK runs in tests. */
export type Reply = { text?: string; tool?: { name: string; input: unknown }; stop?: string; status?: number; waitMs?: number };
type Body = { system: Array<{ text: string }>; tools: Array<{ name: string }>; messages: Array<{ role: string; content: Array<Record<string, unknown>> }> } & Record<string, unknown>;

export async function fakeClaude(reply: (body: Body, call: number) => Reply) {
  const requests: Body[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw) as Body;
    requests.push(body);
    const n = requests.length;
    const r = reply(body, n);
    if (r.status) {
      res.writeHead(r.status, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "nope" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const usage = { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 };
    send("message_start", { message: { id: `msg_${n}`, type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage } });
    let i = 0;
    send("content_block_start", { index: i, content_block: { type: "thinking", thinking: "", signature: "" } });
    send("content_block_delta", { index: i, delta: { type: "signature_delta", signature: `sig_${n}` } });
    send("content_block_stop", { index: i++ });
    if (r.waitMs) await new Promise((ok) => setTimeout(ok, r.waitMs));
    if (r.text) {
      send("content_block_start", { index: i, content_block: { type: "text", text: "" } });
      for (const piece of r.text.match(/[\s\S]{1,7}/g)!) {
        send("content_block_delta", { index: i, delta: { type: "text_delta", text: piece } });
        if (r.waitMs) await new Promise((ok) => setTimeout(ok, 20));
      }
      send("content_block_stop", { index: i++ });
    }
    if (r.tool) {
      send("content_block_start", { index: i, content_block: { type: "tool_use", id: `toolu_${n}`, name: r.tool.name, input: {} } });
      send("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: JSON.stringify(r.tool.input) } });
      send("content_block_stop", { index: i++ });
    }
    send("message_delta", { delta: { stop_reason: r.stop ?? (r.tool ? "tool_use" : "end_turn"), stop_sequence: null }, usage: { output_tokens: 100 } });
    send("message_stop", {});
    res.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close: () => server.close() };
}
