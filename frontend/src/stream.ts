import type { ChatMessage, AnswerResult, StreamUpdate } from "./types";
export function historyFor(messages: Pick<ChatMessage,"role" | "text" | "error">[]) {
  const history = [];
  for (let i = 1; i < messages.length; i++) {
    const pair = [messages[i - 1], messages[i]];
    if (pair[0].role !== "user" || pair[1].role !== "assistant" || pair[1].error) continue;
    for (const { role, text } of pair) {
      history.push({ role, content: Array.from(text).slice(0, 2000).join("") });
    }
  }
  return history.slice(-8);
}

export async function readAnswer(body: ReadableStream<Uint8Array> | null, update: StreamUpdate): Promise<AnswerResult> {
  const reader = body!.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += value ?? "";
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "done") return event;
        if (event.type === "error") throw new Error(event.message);
        update(event);
      }
      if (done) throw new Error("The response ended early. Please retry.");
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
