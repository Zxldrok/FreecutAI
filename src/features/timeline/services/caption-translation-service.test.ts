import { inferCaptionSourceLanguage } from './caption-translation-service';

describe('caption-translation-service', () => {
  it('detects english caption text', () => {
    expect(
      inferCaptionSourceLanguage('what are you doing in the game right now')
    ).toBe('en');
  });

  it('detects french caption text', () => {
    expect(
      inferCaptionSourceLanguage('qu est ce que tu fais dans le jeu en ce moment')
    ).toBe('fr');
  });

  it('returns unknown for ambiguous short text', () => {
    expect(inferCaptionSourceLanguage('hm okay')).toBe('unknown');
  });
});
