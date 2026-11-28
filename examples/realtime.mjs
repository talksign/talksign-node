// node examples/realtime.mjs   (needs TALKSIGN_API_KEY; this call is billed)
import Talksign from 'talksign';

const client = new Talksign();
const { data, usage } = await client.speechToSign.realtime({ text: 'Hello, how are you?', avatar: 'arthur' });
for (const clip of data.playlist) console.log(clip.gloss.padEnd(12), clip.url);
console.log('idle loop:', data.idle?.url);
console.log('cost: $' + usage?.costUsd);
