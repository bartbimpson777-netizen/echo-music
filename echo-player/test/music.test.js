const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSongs, parseLrc, importTracks } = require('../renderer/transfer');

test('CSV, TSV, M3U and pasted text preserve track order', () => {
  assert.deepEqual(parseSongs('Track Name,Artist Name(s)\r\n"Hello, World",Echo'), [['Echo', 'Hello, World']]);
  assert.deepEqual(parseSongs('Name\tArtist\nRiver\tEcho'), [['Echo', 'River']]);
  assert.deepEqual(parseSongs('#EXTM3U\n#EXTINF:100,Echo - River\nMusic - 01.mp3'), [['Echo', 'River']]);
  assert.deepEqual(parseSongs('А — Б\nВ – Г'), [['А','Б'],['В','Г']]);
});

test('LRC timestamps are sorted and repeated lines can be selected', () => {
  assert.deepEqual(parseLrc('[ar:Echo]\n[00:01.50][00:00]River'), [
    {time:0, words:'River'}, {time:1.5, words:'River'},
  ]);
});

test('Yandex URL is resolved through the API in batches', async () => {
  const ids = Array.from({length:102}, (_, i) => String(i));
  const calls = [];
  const ym = async (name, ...args) => {
    calls.push([name,...args]);
    return name === 'playlistRefs' ? ids : args[0];
  };
  const result = await importTracks('https://music.yandex.ru/users/test/playlists/5?lang=ru', ym, () => {}, new AbortController().signal);
  assert.deepEqual(result, [ids, 102]);
  assert.deepEqual(calls[0], ['playlistRefs','test','5']);
  assert.equal(calls.length, 3);
});

test('skip unrelated results and respect cancellation', async () => {
  const tracks = [{artist:'Echo',title:'River'}];
  const ym = async () => ({tracks});
  const job = new AbortController();
  const run = () => importTracks('Echo - River\nDifferent - River', ym, () => {}, job.signal);
  assert.deepEqual(await run(), [tracks,2]);
  job.abort();
  await assert.rejects(run(), {name:'AbortError'});
});

test('Spotify account exports and Takeout use metadata, skip inaccessible videos',async()=>{
  const {spotifyLists,youtubeIds}=require('../renderer/transfer');
  const source=JSON.stringify({playlists:[{name:'One',items:[{track:{artistName:'Band',trackName:'Song'}},{episode:{}}]},{name:'Two',items:[{track:{artistName:'Singer',trackName:'New'}}]}]});
  assert.equal(spotifyLists(source).length,2);
  assert.deepEqual(spotifyLists('{"tracks":[{"artist":"A","track":"B"}]}')[0].songs,[['A','B']]);
  const csv='Playlist ID,Title\nABC,Example\n\nVideo ID,Time Added\nAbc12345-67,2025\n12345678900,2025';
  assert.equal(youtubeIds(csv).length,2);
  const signal=new AbortController().signal;
  const lookup=async id=>id.startsWith('A')?{author_name:'Singer - Topic',title:'New'}:null;
  const search=async (op,q)=>({tracks:q==='Singer New'?[{title:'New',artist:'Singer'}]:[]});
  assert.equal((await importTracks(source,search,()=>{},signal,1))[0].length,1);
  assert.deepEqual(await importTracks(csv,search,()=>{},signal,0,lookup),[[{title:'New',artist:'Singer'}],2]);
});
