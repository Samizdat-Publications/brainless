// Each client builds the right request against a fake fetch. Key values are asserted
// to be in the auth header and nowhere else (not the URL, not the body).
import { describe, expect, it } from 'vitest';
import { HttpError, send } from '../http.js';
import { bodyOf, bytesResponse, headerOf, jsonResponse, makeFetch, noSleep } from '../testing.js';
import { ElevenLabsClient } from './elevenlabs.js';
import { GeminiClient } from './gemini.js';
import { MeshyClient, MeshyTaskError } from './meshy.js';
import { LicenseNotAllowedError, SketchfabClient, isAllowedLicense } from './sketchfab.js';

const KEY = 'fake'.repeat(4); // low-entropy stand-in so secret scanners stay quiet
const PNG = new Uint8Array([137, 80, 78, 71]);

describe('http helper', () => {
  it('retries a 429 using Retry-After, then succeeds', async () => {
    const waits: number[] = [];
    const { f, calls } = makeFetch((_c, i) => (i === 0 ? new Response('slow down', { status: 429, headers: { 'retry-after': '3' } }) : jsonResponse({ ok: true })));
    const res = await send(f, 'https://x.test/a', {}, { service: 't', sleep: async (ms) => void waits.push(ms) });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([3000]);
  });
  it('turns 402 into an insufficient credits error and scrubs the key from errors', async () => {
    const { f } = makeFetch(() => new Response(`bad key ${KEY}`, { status: 402 }));
    const err = await send(f, 'https://x.test/a', {}, { service: 'meshy', secrets: [KEY] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).message).toContain('insufficient credits');
    expect((err as HttpError).message).not.toContain(KEY);
  });
});

describe('gemini client', () => {
  it('posts an image request with the key in a header only', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: Buffer.from(PNG).toString('base64') } }] } }] }));
    const c = new GeminiClient({ apiKey: KEY, fetch: f, sleep: noSleep });
    const r = await c.generateImage({ prompt: 'slime', model: 'gemini-test-model', aspectRatio: '1:1', imageSize: '2K', references: [{ mimeType: 'image/png', data: PNG }] });
    expect(r.images[0]).toEqual(PNG);
    expect(r.model).toBe('gemini-test-model');
    const call = calls[0]!;
    expect(call.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent');
    expect(call.init.method).toBe('POST');
    expect(headerOf(call, 'x-goog-api-key')).toBe(KEY);
    expect(headerOf(call, 'content-type')).toBe('application/json');
    expect(call.url).not.toContain(KEY);
    expect(String(call.init.body)).not.toContain(KEY);
    const body = bodyOf(call) as { contents: Array<{ parts: unknown[] }>; generationConfig: { responseModalities: string[]; imageConfig: { aspectRatio: string; imageSize: string } } };
    expect(body.contents[0]!.parts).toHaveLength(2);
    expect(body.generationConfig.responseModalities).toEqual(['IMAGE']);
    expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: '1:1', imageSize: '2K' });
  });
  it('takes the model from config when none is given', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ candidates: [{ content: { parts: [{ inlineData: { data: 'AAAA' } }] } }] }));
    await new GeminiClient({ apiKey: KEY, fetch: f }).generateImage({ prompt: 'x' });
    expect(calls[0]!.url).toContain('/models/gemini-nano-banana-2.1:generateContent');
  });
  it('reports a refusal when no image comes back', async () => {
    const { f } = makeFetch(() => jsonResponse({ candidates: [{ content: { parts: [{ text: 'no' }] } }] }));
    await expect(new GeminiClient({ apiKey: KEY, fetch: f }).generateImage({ prompt: 'x' })).rejects.toThrow(/no image/);
  });
});

describe('meshy client', () => {
  it('creates an image-to-3D task with a Bearer header and the Noclip defaults', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ result: 'task-1' }));
    const c = new MeshyClient({ apiKey: KEY, fetch: f, sleep: noSleep });
    expect(await c.createImageTo3d({ imageUrl: 'data:image/png;base64,AAAA', targetPolycount: 30000 })).toBe('task-1');
    const call = calls[0]!;
    expect(call.url).toBe('https://api.meshy.ai/openapi/v1/image-to-3d');
    expect(call.init.method).toBe('POST');
    expect(headerOf(call, 'authorization')).toBe(`Bearer ${KEY}`);
    expect(String(call.init.body)).not.toContain(KEY);
    expect(bodyOf(call)).toMatchObject({ ai_model: 'meshy-7.1', image_url: 'data:image/png;base64,AAAA', should_texture: true, enable_pbr: true, should_remesh: true, topology: 'triangle', target_polycount: 30000, target_formats: ['glb'], origin_at: 'bottom' });
  });
  it('builds remesh and retexture requests', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ result: 'task-2' }));
    const c = new MeshyClient({ apiKey: KEY, fetch: f });
    await c.createRemesh({ inputTaskId: 'task-1', targetPolycount: 8000 });
    await c.createRetexture({ inputTaskId: 'task-1', textStylePrompt: 'wet agar sheen' });
    expect(calls[0]!.url).toBe('https://api.meshy.ai/openapi/v1/remesh');
    expect(bodyOf(calls[0]!)).toMatchObject({ input_task_id: 'task-1', target_polycount: 8000, topology: 'triangle' });
    expect(calls[1]!.url).toBe('https://api.meshy.ai/openapi/v1/retexture');
    expect(bodyOf(calls[1]!)).toMatchObject({ input_task_id: 'task-1', text_style_prompt: 'wet agar sheen', enable_pbr: true });
    expect(() => c.retextureBody({})).toThrow(/inputTaskId or modelUrl/);
  });
  it('polls until SUCCEEDED, sleeping between reads', async () => {
    const statuses = ['PENDING', 'IN_PROGRESS', 'SUCCEEDED'];
    const { f, calls } = makeFetch((_c, i) => jsonResponse({ id: 't', status: statuses[i], progress: i * 50, model_urls: { glb: 'https://assets.meshy.test/m.glb?Signature=zzz' } }));
    const sleeps: number[] = [];
    const c = new MeshyClient({ apiKey: KEY, fetch: f, sleep: async (ms) => void sleeps.push(ms) });
    const t = await c.poll('image-to-3d', 't', { intervalMs: 10 });
    expect(t.status).toBe('SUCCEEDED');
    expect(calls.map((x) => x.init.method)).toEqual(['GET', 'GET', 'GET']);
    expect(calls[0]!.url).toBe('https://api.meshy.ai/openapi/v1/image-to-3d/t');
    expect(sleeps).toEqual([10, 10]);
  });
  it('throws on a failed task and on timeout', async () => {
    const failed = makeFetch(() => jsonResponse({ id: 't', status: 'FAILED', task_error: { message: 'bad image' } }));
    await expect(new MeshyClient({ apiKey: KEY, fetch: failed.f }).poll('image-to-3d', 't')).rejects.toThrow(/FAILED.*bad image/);
    const slow = makeFetch(() => jsonResponse({ id: 't', status: 'IN_PROGRESS' }));
    const c = new MeshyClient({ apiKey: KEY, fetch: slow.f, sleep: noSleep });
    await expect(c.poll('remesh', 't', { intervalMs: 10, timeoutMs: 20 })).rejects.toBeInstanceOf(MeshyTaskError);
  });
  it('reads the balance and downloads without sending the key', async () => {
    const { f, calls } = makeFetch((c) => (c.url.endsWith('/balance') ? jsonResponse({ balance: 412 }) : bytesResponse(PNG)));
    const c = new MeshyClient({ apiKey: KEY, fetch: f });
    expect(await c.balance()).toBe(412);
    expect(await c.download('https://assets.meshy.test/m.glb?Signature=zzz')).toEqual(PNG);
    expect(calls[0]!.url).toBe('https://api.meshy.ai/openapi/v1/balance');
    expect(headerOf(calls[1]!, 'authorization')).toBeNull();
  });
});

describe('sketchfab client', () => {
  const model = (slug: string) => ({ uid: 'u1', name: 'Petri dish', viewerUrl: 'https://sketchfab.com/3d-models/u1', faceCount: 900, isDownloadable: true, license: { slug, label: slug.toUpperCase() }, user: { displayName: 'Ann' }, archives: { glb: { size: 1000 } } });
  it('reads model info with the Token header and returns the license', async () => {
    const { f, calls } = makeFetch(() => jsonResponse(model('cc0')));
    const info = await new SketchfabClient({ token: KEY, fetch: f }).info('u1');
    expect(calls[0]!.url).toBe('https://api.sketchfab.com/v3/models/u1');
    expect(headerOf(calls[0]!, 'authorization')).toBe(`Token ${KEY}`);
    expect(info).toMatchObject({ uid: 'u1', license: 'cc0', author: 'Ann', faceCount: 900 });
  });
  it('gets the download url for an allowed license', async () => {
    const { f, calls } = makeFetch((c) => (c.url.endsWith('/download') ? jsonResponse({ glb: { url: 'https://dl.test/a.glb?Signature=q', size: 1000 } }) : jsonResponse(model('by'))));
    const d = await new SketchfabClient({ token: KEY, fetch: f }).downloadInfo('u1');
    expect(d.format).toBe('glb');
    expect(d.url).toContain('dl.test');
    expect(calls.map((x) => x.url)).toEqual(['https://api.sketchfab.com/v3/models/u1', 'https://api.sketchfab.com/v3/models/u1/download']);
  });
  it('refuses a disallowed license before asking for a download link', async () => {
    const { f, calls } = makeFetch(() => jsonResponse(model('by-nc')));
    await expect(new SketchfabClient({ token: KEY, fetch: f }).downloadInfo('u1')).rejects.toBeInstanceOf(LicenseNotAllowedError);
    expect(calls).toHaveLength(1);
    expect(isAllowedLicense('cc0')).toBe(true);
    expect(isAllowedLicense('by-sa')).toBe(false);
    expect(isAllowedLicense(null)).toBe(false);
  });
  it('searches only under an allowed license', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ results: [{ uid: 'a', name: 'n', isDownloadable: true }] }));
    const c = new SketchfabClient({ token: KEY, fetch: f });
    const r = await c.search('petri dish', { maxFaces: 50000 });
    expect(r[0]!.license).toBe('cc0');
    expect(calls[0]!.url).toContain('license=cc0');
    expect(calls[0]!.url).toContain('downloadable=true');
    expect(calls[0]!.url).toContain('max_face_count=50000');
    await expect(c.search('x', { license: 'by-nc' })).rejects.toBeInstanceOf(LicenseNotAllowedError);
  });
});

describe('elevenlabs client', () => {
  it('designs a voice from text and decodes the previews', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ previews: [{ generated_voice_id: 'gv1', audio_base_64: Buffer.from(PNG).toString('base64'), media_type: 'audio/mpeg', duration_secs: 4.2 }] }));
    const c = new ElevenLabsClient({ apiKey: KEY, fetch: f });
    const p = await c.designVoice({ description: 'dry lab PA voice, calm', text: 'x'.repeat(120) });
    expect(p[0]).toMatchObject({ generatedVoiceId: 'gv1', durationSecs: 4.2 });
    expect(p[0]!.audio).toEqual(PNG);
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-voice/design');
    expect(headerOf(calls[0]!, 'xi-api-key')).toBe(KEY);
    expect(String(calls[0]!.init.body)).not.toContain(KEY);
    expect(bodyOf(calls[0]!)).toMatchObject({ voice_description: 'dry lab PA voice, calm', model_id: 'eleven_ttv_v3' });
  });
  it('saves a chosen preview as a voice', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ voice_id: 'voice-9' }));
    expect(await new ElevenLabsClient({ apiKey: KEY, fetch: f }).saveVoice({ name: 'PA', description: 'd', generatedVoiceId: 'gv1' })).toBe('voice-9');
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-voice');
    expect(bodyOf(calls[0]!)).toEqual({ voice_name: 'PA', voice_description: 'd', generated_voice_id: 'gv1' });
  });
  it('builds a TTS request with the voice in the path', async () => {
    const { f, calls } = makeFetch(() => bytesResponse(PNG));
    const audio = await new ElevenLabsClient({ apiKey: KEY, fetch: f }).tts({ voiceId: 'voice-9', text: 'Specimen ready.' });
    expect(audio).toEqual(PNG);
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice-9?output_format=mp3_44100_128');
    expect(calls[0]!.init.method).toBe('POST');
    expect(bodyOf(calls[0]!)).toMatchObject({ text: 'Specimen ready.', model_id: 'eleven_v4' });
  });
  it('builds an SFX request with the loop option', async () => {
    const { f, calls } = makeFetch(() => bytesResponse(PNG));
    const r = await new ElevenLabsClient({ apiKey: KEY, fetch: f }).sfx({ text: 'incubator hum', durationSeconds: 8, loop: true });
    expect(r.loopApplied).toBe(true);
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128');
    expect(bodyOf(calls[0]!)).toMatchObject({ text: 'incubator hum', duration_seconds: 8, loop: true, model_id: 'eleven_text_to_sound_v2', prompt_influence: 0.5 });
  });
  it('retries an SFX once without loop when the API rejects it with 422', async () => {
    const { f, calls } = makeFetch((_c, i) => (i === 0 ? new Response('loop not supported', { status: 422 }) : bytesResponse(PNG)));
    const r = await new ElevenLabsClient({ apiKey: KEY, fetch: f }).sfx({ text: 'hum', durationSeconds: 4, loop: true });
    expect(r.loopApplied).toBe(false);
    expect(calls).toHaveLength(2);
    expect(bodyOf(calls[1]!)).not.toHaveProperty('loop');
  });
  it('builds a music request and reads the balance', async () => {
    const { f, calls } = makeFetch((c) => (c.url.includes('/music') ? bytesResponse(PNG) : jsonResponse({ tier: 'creator', character_count: 100, character_limit: 1000 })));
    const c = new ElevenLabsClient({ apiKey: KEY, fetch: f });
    await c.music({ prompt: 'warm lab ambience', lengthMs: 60000 });
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128');
    expect(bodyOf(calls[0]!)).toMatchObject({ prompt: 'warm lab ambience', music_length_ms: 60000, model_id: 'music_v2_5', force_instrumental: true });
    expect(await c.balance()).toEqual({ tier: 'creator', used: 100, limit: 1000, left: 900 });
    expect(calls[1]!.init.method).toBe('GET');
  });
});
