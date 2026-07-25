import {
  analyzeAudioActivityWindows,
  buildTikTokCaptionStyle,
  combineActivityWindows,
  computeGamingClipFocusPoint,
  computeTikTokCropTransform,
  detectGamingFacecamRegion,
  findLowActivityRegionsFromWindows,
  mergeTimeRanges,
} from './tiktok-auto-edit-service';

describe('tiktok-auto-edit-service', () => {
  it('merges overlapping and near-adjacent time ranges', () => {
    expect(
      mergeTimeRanges([
        { startSeconds: 0.2, endSeconds: 0.8 },
        { startSeconds: 0.82, endSeconds: 1.4 },
        { startSeconds: 2.1, endSeconds: 2.8 },
      ])
    ).toEqual([
      { startSeconds: 0.2, endSeconds: 1.4 },
      { startSeconds: 2.1, endSeconds: 2.8 },
    ]);
  });

  it('computes a vertical crop transform that follows the subject horizontally', () => {
    const centered = computeTikTokCropTransform({
      sourceWidth: 1920,
      sourceHeight: 1080,
      canvasWidth: 1080,
      canvasHeight: 1920,
    });
    const leftFocused = computeTikTokCropTransform({
      sourceWidth: 1920,
      sourceHeight: 1080,
      canvasWidth: 1080,
      canvasHeight: 1920,
      focusX: 0.25,
    });
    const rightFocused = computeTikTokCropTransform({
      sourceWidth: 1920,
      sourceHeight: 1080,
      canvasWidth: 1080,
      canvasHeight: 1920,
      focusX: 0.75,
    });

    expect(centered.width).toBeGreaterThan(1080);
    expect(centered.height).toBe(1920);
    expect(centered.x).toBe(0);
    expect(leftFocused.x).toBeGreaterThan(0);
    expect(rightFocused.x).toBeLessThan(0);
  });

  it('detects a persistent facecam region anchored in a corner', () => {
    const facecam = detectGamingFacecamRegion([
      { x: 0.02, y: 0.03, width: 0.17, height: 0.18 },
      { x: 0.03, y: 0.04, width: 0.16, height: 0.18 },
      { x: 0.02, y: 0.02, width: 0.18, height: 0.19 },
      { x: 0.04, y: 0.03, width: 0.16, height: 0.17 },
      { x: 0.03, y: 0.05, width: 0.16, height: 0.18 },
    ]);

    expect(facecam?.corner).toBe('top-left');
    expect(facecam?.confidence ?? 0).toBeGreaterThan(0.45);
    expect(facecam?.region.width ?? 0).toBeGreaterThan(0.14);
  });

  it('keeps detecting a small corner facecam even with tiny face boxes', () => {
    const facecam = detectGamingFacecamRegion([
      { x: 0.06, y: 0.05, width: 0.07, height: 0.09 },
      { x: 0.05, y: 0.06, width: 0.08, height: 0.1 },
      { x: 0.06, y: 0.05, width: 0.07, height: 0.1 },
      { x: 0.07, y: 0.04, width: 0.08, height: 0.09 },
      { x: 0.06, y: 0.05, width: 0.07, height: 0.09 },
    ]);

    expect(facecam?.corner).toBe('top-left');
    expect(facecam?.confidence ?? 0).toBeGreaterThan(0.35);
  });

  it('ignores extra non-corner face detections when a corner facecam stays dominant', () => {
    const facecam = detectGamingFacecamRegion([
      { x: 0.04, y: 0.05, width: 0.09, height: 0.12 },
      { x: 0.44, y: 0.32, width: 0.1, height: 0.14 },
      { x: 0.05, y: 0.06, width: 0.1, height: 0.11 },
      { x: 0.48, y: 0.34, width: 0.11, height: 0.13 },
      { x: 0.04, y: 0.05, width: 0.1, height: 0.12 },
      { x: 0.43, y: 0.3, width: 0.09, height: 0.12 },
      { x: 0.05, y: 0.04, width: 0.09, height: 0.11 },
    ]);

    expect(facecam?.corner).toBe('top-left');
    expect(facecam?.confidence ?? 0).toBeGreaterThan(0.35);
  });

  it('shifts gaming focus between facecam and gameplay instead of hugging the webcam', () => {
    const focus = computeGamingClipFocusPoint({
      facecam: {
        corner: 'top-left',
        confidence: 0.8,
        region: { x: 0.03, y: 0.04, width: 0.16, height: 0.18 },
      },
    });

    expect(focus.x).toBeGreaterThan(0.4);
    expect(focus.x).toBeLessThan(0.58);
    expect(focus.y).toBeGreaterThan(0.44);
  });

  it('derives low-activity regions only when audio and motion are both low', () => {
    const windows = combineActivityWindows(
      [
        { startSeconds: 0, endSeconds: 0.8, rmsDb: -32, peakDb: -20 },
        { startSeconds: 0.8, endSeconds: 1.6, rmsDb: -34, peakDb: -22 },
        { startSeconds: 1.6, endSeconds: 2.4, rmsDb: -12, peakDb: -4 },
      ],
      [
        { startSeconds: 0, endSeconds: 0.8, motion: 0.04 },
        { startSeconds: 0.8, endSeconds: 1.6, motion: 0.06 },
        { startSeconds: 1.6, endSeconds: 2.4, motion: 0.02 },
      ],
    );

    expect(
      findLowActivityRegionsFromWindows(windows, {
        minDurationMs: 1200,
        audioThresholdDb: -28,
        motionThreshold: 0.1,
      })
    ).toEqual([{ startSeconds: 0, endSeconds: 1.6 }]);
  });

  it('builds caption styling sized for vertical short-form video', () => {
    const style = buildTikTokCaptionStyle(1080, 1920);
    const punchyStyle = buildTikTokCaptionStyle(1080, 1920, { punchier: true });

    expect(style.fontFamily).toBe('Poppins');
    expect(style.fontSize).toBeGreaterThanOrEqual(42);
    expect(style.transform?.width).toBeGreaterThan(900);
    expect(style.stroke?.width).toBeGreaterThanOrEqual(3);
    expect((punchyStyle.fontSize ?? 0)).toBeGreaterThan(style.fontSize ?? 0);
    expect((punchyStyle.stroke?.width ?? 0)).toBeGreaterThan(style.stroke?.width ?? 0);
    expect((punchyStyle.transform?.height ?? 0)).toBeGreaterThan(style.transform?.height ?? 0);
  });

  it('analyzes audio activity windows from waveform peaks', () => {
    const peaks = new Float32Array([0.1, 0.1, 0.1, 0.1, 0.8, 0.8, 0.8, 0.8]);
    const windows = analyzeAudioActivityWindows(peaks, 4, 1000);

    expect(windows).toHaveLength(2);
    expect(windows[0]?.rmsDb).toBeLessThan(windows[1]?.rmsDb ?? 0);
    expect(windows[0]?.startSeconds).toBe(0);
    expect(windows[1]?.endSeconds).toBe(2);
  });
});
