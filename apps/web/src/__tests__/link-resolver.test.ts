import { describe, expect, it } from 'vitest';
import {
  buildShareUrl,
  encodeStartAppParam,
  extractStartAppParam,
  parseStartAppParam,
  resolveStartAppParam,
} from '@/lib/link-resolver';

describe('Dual-Launch Link Resolver (Web <-> Telegram Mini App)', () => {
  const roundTripCases: ReadonlyArray<{
    readonly label: string;
    readonly startApp: string;
    readonly webPath: string;
  }> = [
    {
      label: 'room join code (alphanumeric)',
      startApp: 'j_A7K9P2',
      webPath: '/join/A7K9P2',
    },
    {
      label: 'room join code (hyphenated)',
      startApp: 'j_ABC-123',
      webPath: '/join/ABC-123',
    },
    {
      label: 'game slug',
      startApp: 'g_tic-tac-toe',
      webPath: '/games/tic-tac-toe',
    },
    {
      label: 'game slug with mode',
      startApp: 'g_tetris__sprint',
      webPath: '/games/tetris?mode=sprint',
    },
    {
      label: 'game slug with underscored mode',
      startApp: 'g_2048__time_attack',
      webPath: '/games/2048?mode=time_attack',
    },
    {
      label: 'game challenge run id (base64url)',
      startApp: 'c_tetris__AZS30nwAcAAAgAAAAAAAAQ',
      webPath: '/games/tetris?challenge=AZS30nwAcAAAgAAAAAAAAQ',
    },
    {
      label: 'game challenge run id containing double underscore',
      startApp: 'c_snake__ab__cd12',
      webPath: '/games/snake?challenge=ab__cd12',
    },
    {
      label: 'daily challenges',
      startApp: 'd',
      webPath: '/daily',
    },
    {
      label: 'public user profile',
      startApp: 'u_alex_99',
      webPath: '/u/alex_99',
    },
  ];

  for (const testCase of roundTripCases) {
    it(`roundtrips ${testCase.label}: ${testCase.startApp} <-> ${testCase.webPath}`, () => {
      const resolvedPath = resolveStartAppParam(testCase.startApp);
      expect(resolvedPath).toBe(testCase.webPath);

      const reEncoded = encodeStartAppParam(resolvedPath);
      expect(reEncoded).toBe(testCase.startApp);
    });
  }

  it('returns structured parsed targets for all supported formats', () => {
    expect(parseStartAppParam('j_A7K9P2')).toEqual({
      kind: 'join',
      code: 'A7K9P2',
      path: '/join/A7K9P2',
    });
    expect(parseStartAppParam('g_tetris__marathon')).toEqual({
      kind: 'game',
      slug: 'tetris',
      mode: 'marathon',
      path: '/games/tetris?mode=marathon',
    });
    expect(parseStartAppParam('c_2048__run-42')).toEqual({
      kind: 'game',
      slug: '2048',
      challenge: 'run-42',
      path: '/games/2048?challenge=run-42',
    });
    expect(parseStartAppParam('d')).toEqual({
      kind: 'daily',
      path: '/daily',
    });
    expect(parseStartAppParam('u_nvc_player')).toEqual({
      kind: 'user',
      username: 'nvc_player',
      path: '/u/nvc_player',
    });
  });

  it('falls back to "/" for empty, malformed, unsafe, or oversized startapp payloads', () => {
    const invalidPayloads: ReadonlyArray<string | null | undefined> = [
      undefined,
      null,
      '',
      '   ',
      'unknown',
      'x_tetris',
      'j_',
      'j_ab',
      'j_../admin',
      'j_ABC--123',
      'j_ABC/123',
      'g_',
      'g_Tetris',
      'g_tetris__',
      'g_tetris__bad__mode',
      'g_tetris__UPPER',
      'c_tetris',
      'c_tetris__',
      'c_INVALID__abc',
      'u_',
      'u_a',
      'u_../root',
      'u_user name',
      `g_${'a'.repeat(63)}`,
      'g_snake?evil=1',
    ];

    for (const payload of invalidPayloads) {
      expect(resolveStartAppParam(payload), `payload "${String(payload)}"`).toBe('/');
      expect(parseStartAppParam(payload)).toEqual({ kind: 'home', path: '/' });
    }
  });

  it('returns null from encodeStartAppParam for unsupported, external, or oversized web paths', () => {
    expect(encodeStartAppParam('/')).toBeNull();
    expect(encodeStartAppParam('/settings')).toBeNull();
    expect(encodeStartAppParam('https://evil.example/daily')).toBeNull();
    expect(encodeStartAppParam('//evil.example/daily')).toBeNull();
    expect(encodeStartAppParam('/join/ab')).toBeNull();
    expect(encodeStartAppParam(`/games/${'a'.repeat(63)}`)).toBeNull();
  });

  it('builds Browser/PWA share URLs with origin + canonical web path', () => {
    expect(
      buildShareUrl('/join/A7K9P2', {
        isTelegramMiniApp: false,
        origin: 'https://gamehub.nvclab.com/',
        telegramBotUsername: 'gamehub_bot',
        telegramAppShortName: 'play',
      }),
    ).toBe('https://gamehub.nvclab.com/join/A7K9P2');

    expect(
      buildShareUrl('/games/tetris?mode=sprint', {
        isTelegramMiniApp: false,
        origin: 'https://gamehub.nvclab.com',
      }),
    ).toBe('https://gamehub.nvclab.com/games/tetris?mode=sprint');

    expect(
      buildShareUrl('https://evil.example/phish', {
        isTelegramMiniApp: false,
        origin: 'https://gamehub.nvclab.com',
      }),
    ).toBe('https://gamehub.nvclab.com/');
  });

  it('builds Telegram Direct Link share URLs inside Telegram Mini App when bot & app are configured', () => {
    expect(
      buildShareUrl('/join/A7K9P2', {
        isTelegramMiniApp: true,
        origin: 'https://gamehub.nvclab.com',
        telegramBotUsername: '@gamehub_bot',
        telegramAppShortName: 'play',
      }),
    ).toBe('https://t.me/gamehub_bot/play?startapp=j_A7K9P2');

    expect(
      buildShareUrl('/games/tetris?challenge=run42', {
        isTelegramMiniApp: true,
        origin: 'https://gamehub.nvclab.com',
        telegramBotUsername: 'gamehub_bot',
        telegramAppShortName: 'play',
      }),
    ).toBe('https://t.me/gamehub_bot/play?startapp=c_tetris__run42');

    expect(
      buildShareUrl('/', {
        isTelegramMiniApp: true,
        origin: 'https://gamehub.nvclab.com',
        telegramBotUsername: 'gamehub_bot',
        telegramAppShortName: 'play',
      }),
    ).toBe('https://t.me/gamehub_bot/play');

    // Falls back to canonical web URL when Telegram bot/app metadata is missing
    expect(
      buildShareUrl('/daily', {
        isTelegramMiniApp: true,
        origin: 'https://gamehub.nvclab.com',
        telegramBotUsername: '',
        telegramAppShortName: '',
      }),
    ).toBe('https://gamehub.nvclab.com/daily');
  });

  it('extracts startapp payload from initDataUnsafe.start_param and URL query parameters', () => {
    expect(
      extractStartAppParam('?startapp=d', {
        initDataUnsafe: { start_param: 'j_A7K9P2' },
      }),
    ).toBe('j_A7K9P2');

    expect(extractStartAppParam('?tgWebAppStartParam=g_snake__classic', null)).toBe(
      'g_snake__classic',
    );
    expect(extractStartAppParam('?startapp=u_alex', null)).toBe('u_alex');
    expect(extractStartAppParam('?foo=bar', null)).toBeNull();
    expect(extractStartAppParam('', undefined)).toBeNull();
  });
});
