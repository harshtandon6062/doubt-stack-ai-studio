// SSE boundaries can straddle UTF-8 bytes and network chunks.
export async function* events(body) {
  let pending = '';
  const decoder = new TextDecoder();
  const parse = (frame) => {
    const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    return !data || data === '[DONE]' ? null : JSON.parse(data);
  };
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    pending = pending.replace(/\r\n/g, '\n');
    let end;
    while ((end = pending.indexOf('\n\n')) >= 0) {
      const event = parse(pending.slice(0, end)); pending = pending.slice(end + 2);
      if (event) yield event;
    }
  }
  pending += decoder.decode();
  if (pending.trim()) { const event = parse(pending); if (event) yield event; }
}
