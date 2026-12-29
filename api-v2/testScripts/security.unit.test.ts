import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedDlsuAccount,
  readCookie,
  safeEqualState,
  generateOAuthState,
  OAUTH_STATE_COOKIE,
} from '../src/config/auth.js';
import {
  ScraperExecutionGuard,
  isScraperAuthorized,
  isScraperEnabled,
  parseAdminEmails,
  validateFetchInput,
} from '../src/config/scraper.js';

describe('isAllowedDlsuAccount (Issue #40)', () => {
  it('accepts verified @dlsu.edu.ph accounts', () => {
    assert.equal(
      isAllowedDlsuAccount({
        email: 'juan_delacruz@dlsu.edu.ph',
        email_verified: true,
        hd: 'dlsu.edu.ph',
      }),
      true,
    );
    assert.equal(
      isAllowedDlsuAccount({
        email: '  Student@DLSU.EDU.PH ',
        email_verified: true,
      }),
      true,
    );
  });

  it('rejects non-DLSU, lookalike, unverified, and mismatched-hd accounts', () => {
    const cases = [
      { email: 'user@gmail.com', email_verified: true },
      { email: 'user@evil-dlsu.edu.ph', email_verified: true },
      { email: 'user@dlsu.edu.ph.evil.com', email_verified: true },
      { email: '@dlsu.edu.ph', email_verified: true },
      { email: 'user@sub@dlsu.edu.ph', email_verified: true },
      { email: 'student@dlsu.edu.ph', email_verified: false },
      { email: 'student@dlsu.edu.ph' },
      { email: 'student@dlsu.edu.ph', email_verified: true, hd: 'other.edu' },
      { email: 'student@dlsu.edu.ph', email_verified: true, hd: 123 },
      { email: 42, email_verified: true },
      {},
    ];
    for (const c of cases) {
      assert.equal(isAllowedDlsuAccount(c), false, `Expected rejection for ${JSON.stringify(c)}`);
    }
  });
});

describe('OAuth CSRF state helpers', () => {
  it('generates distinct CSPRNG state values and compares in constant time', () => {
    const a = generateOAuthState();
    const b = generateOAuthState();
    assert.notEqual(a, b);
    assert.equal(safeEqualState(a, a), true);
    assert.equal(safeEqualState(a, b), false);
    assert.equal(safeEqualState(a, ''), false);
    assert.equal(safeEqualState('', a), false);
    assert.equal(safeEqualState('short', 'longer-value'), false);
  });

  it('reads named cookie accurately', () => {
    assert.equal(readCookie(`foo=bar; ${OAUTH_STATE_COOKIE}=abc123; baz=qux`, OAUTH_STATE_COOKIE), 'abc123');
    assert.equal(readCookie('other=1', OAUTH_STATE_COOKIE), null);
    assert.equal(readCookie(undefined, OAUTH_STATE_COOKIE), null);
  });
});

describe('Scraper security & resource controls', () => {
  it('disables scraper by default unless ENABLE_COURSE_SCRAPER=true', () => {
    assert.equal(isScraperEnabled({}), false);
    assert.equal(isScraperEnabled({ ENABLE_COURSE_SCRAPER: 'false' }), false);
    assert.equal(isScraperEnabled({ ENABLE_COURSE_SCRAPER: '1' }), false);
    assert.equal(isScraperEnabled({ ENABLE_COURSE_SCRAPER: 'true' }), true);
  });

  it('enforces default-deny admin allowlist scoped to @dlsu.edu.ph', () => {
    const allow = parseAdminEmails('Admin1@dlsu.edu.ph, outsider@gmail.com, admin2@DLSU.edu.ph');
    assert.deepEqual(allow, ['admin1@dlsu.edu.ph', 'admin2@dlsu.edu.ph']);
    assert.equal(isScraperAuthorized('admin1@dlsu.edu.ph', allow), true);
    assert.equal(isScraperAuthorized('student@dlsu.edu.ph', allow), false);
    assert.equal(isScraperAuthorized('outsider@gmail.com', allow), false);
    assert.equal(isScraperAuthorized('admin1@dlsu.edu.ph', []), false);
  });

  it('validates fetch input and rejects injection/out-of-range values', () => {
    assert.deepEqual(validateFetchInput({ campus: 1, part: 2, term: 1251, course: 'csarch1' }), {
      ok: true,
      value: { campus: 1, part: 2, term: 1251, course: 'CSARCH1' },
    });
    assert.equal(validateFetchInput({ campus: -1 }).ok, false);
    assert.equal(validateFetchInput({ campus: 100 }).ok, false);
    assert.equal(validateFetchInput({ part: 1.5 }).ok, false);
    assert.equal(validateFetchInput({ course: 'CS; rm -rf /' }).ok, false);
    assert.equal(validateFetchInput({ course: '--flag' }).ok, false);
    assert.equal(validateFetchInput({ course: '$(whoami)' }).ok, false);
  });

  it('enforces single-flight execution and cooldown window', () => {
    const guard = new ScraperExecutionGuard();
    assert.equal(guard.tryAcquire(60_000, 1_000), 'ok');
    assert.equal(guard.tryAcquire(60_000, 2_000), 'busy');
    guard.release(5_000);
    assert.equal(guard.tryAcquire(60_000, 10_000), 'cooldown');
    assert.equal(guard.tryAcquire(60_000, 65_000), 'ok');
    guard.release(66_000);
  });
});
