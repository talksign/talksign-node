// node examples/live-stream.mjs   (needs TALKSIGN_API_KEY; each sentence is billed)
import Talksign from 'talksign';

const client = new Talksign();
const stream = client.echo.stream({ avatar: 'arthur', language: 'asl' });

stream.on('sentence', (e) => console.log(`\n[${e.index}] ${e.text}  (${e.glosses.join(' ')})`));
stream.on('clip', (e) => console.log('  clip', e.clip.gloss));
stream.on('idle', () => console.log('  (idle)'));
stream.on('error', (e) => console.error('  error:', e.error.message));

// Pretend this is an LLM streaming tokens.
const answer = 'Sure! The train leaves at nine. Platform four is on your left.';
for (const token of answer.match(/\S+\s*/g)) {
  stream.pushText(token);
  await new Promise((r) => setTimeout(r, 40));
}
await stream.close();
