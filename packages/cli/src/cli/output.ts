import { Writable } from 'stream';

/**
 * Line output that survives a reader closing early, as in `roon-cli ... | head`. Only the output stops then: ending
 * the process could interrupt a change between two requests.
 */
export function lineWriter(stream: Writable): (text: string) => void {
  let open = true;
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
    open = false;
  });
  return (text) => { if (open) stream.write(`${text}\n`); };
}
