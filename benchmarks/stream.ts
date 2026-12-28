// The chat route emits one JSON data line per SSE frame. Record arrival before buffering the next chunk.
export async function readChat(response: Response, onFrame: (frame: unknown) => void) {
  if (!response.body) throw new Error('Missing chat stream');
  let pending = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith('data:')) onFrame(JSON.parse(line.slice(5)));
    }
  }
  if (pending.trim()) throw new Error('Incomplete chat frame');
}
