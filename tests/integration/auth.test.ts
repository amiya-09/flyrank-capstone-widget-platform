import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { disconnectDatabase, prisma, resetDatabase } from '../helpers/db';
import { buildTestApp, TEST_JWT_SECRET } from '../helpers/testApp';

const { app } = buildTestApp();

const bakery = {
  email: 'owner@sweetcrumbs.test',
  password: 'correct-horse-battery',
  companyName: 'Sweet Crumbs',
};

async function register(body: Record<string, unknown> = bakery) {
  return request(app).post('/auth/register').send(body);
}

async function tokenFor(body = bakery): Promise<string> {
  const res = await register(body);
  return res.body.token as string;
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

describe('POST /auth/register', () => {
  it('creates the owner and returns a token, never the password or its hash', async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: 3600,
      owner: { email: bakery.email, companyName: bakery.companyName },
    });
    expect(typeof res.body.token).toBe('string');
    expect(JSON.stringify(res.body)).not.toContain(bakery.password);
    expect(res.body.owner.passwordHash).toBeUndefined();
  });

  it('stores a bcrypt hash, not the plain password', async () => {
    await register();

    const user = await prisma.user.findUniqueOrThrow({ where: { email: bakery.email } });
    expect(user.passwordHash).not.toBe(bakery.password);
    expect(user.passwordHash).toMatch(/^\$2[aby]\$/);
    await expect(bcrypt.compare(bakery.password, user.passwordHash)).resolves.toBe(true);
  });

  it('trims and lowercases the email so one person gets one account', async () => {
    const res = await register({ ...bakery, email: '  Owner@SweetCrumbs.TEST ' });

    expect(res.status).toBe(201);
    expect(res.body.owner.email).toBe('owner@sweetcrumbs.test');
  });

  it('returns 409 when the email is already taken, whatever its case', async () => {
    await register();
    const res = await register({ ...bakery, email: 'OWNER@sweetcrumbs.test' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('creates exactly one account when two sign-ups with the same email race', async () => {
    const [a, b] = await Promise.all([register(), register()]);

    expect([a.status, b.status].sort()).toEqual([201, 409]);
    await expect(prisma.user.count()).resolves.toBe(1);
  });

  it.each([
    ['missing fields', {}, ['email', 'password', 'companyName']],
    ['a bad email', { ...bakery, email: 'not-an-email' }, ['email']],
    ['a short password', { ...bakery, password: 'short' }, ['password']],
    ['a password over 72 bytes', { ...bakery, password: 'é'.repeat(37) }, ['password']],
    ['an empty company name', { ...bakery, companyName: '   ' }, ['companyName']],
  ])('returns 400 with field details for %s', async (_label, body, fields) => {
    const res = await register(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const reported = (res.body.error.details as { field: string }[]).map((d) => d.field);
    expect(reported).toEqual(expect.arrayContaining(fields));
    await expect(prisma.user.count()).resolves.toBe(0);
  });
});

describe('POST /auth/login', () => {
  beforeEach(async () => {
    await register();
  });

  it('returns a working token for the right email and password', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'Owner@SweetCrumbs.test', password: bakery.password });

    expect(res.status).toBe(200);
    expect(res.body.owner.email).toBe(bakery.email);

    const me = await request(app).get('/auth/me').set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrongPassword = await request(app)
      .post('/auth/login')
      .send({ email: bakery.email, password: 'wrong-password-123' });
    const unknownEmail = await request(app)
      .post('/auth/login')
      .send({ email: 'nobody@nowhere.test', password: 'wrong-password-123' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('still runs a bcrypt check for an unknown email, so it is not faster to answer', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');

    await request(app).post('/auth/login').send({ email: 'nobody@nowhere.test', password: 'whatever-123' });

    expect(compare).toHaveBeenCalledTimes(1);
    compare.mockRestore();
  });

  it('returns 400 when the password is missing', async () => {
    const res = await request(app).post('/auth/login').send({ email: bakery.email });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /auth/me (the auth check)', () => {
  it('returns the logged-in owner without the password hash', async () => {
    const token = await tokenFor();

    const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.owner).toMatchObject({ email: bakery.email, companyName: bakery.companyName });
    expect(res.body.owner.passwordHash).toBeUndefined();
  });

  it('returns 401 MISSING_TOKEN with no Authorization header', async () => {
    const res = await request(app).get('/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MISSING_TOKEN');
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it.each(['Token abc', 'Bearer', 'Basic dXNlcjpwYXNz'])(
    'returns 401 MISSING_TOKEN for a malformed header: "%s"',
    async (header) => {
      const res = await request(app).get('/auth/me').set('Authorization', header);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('MISSING_TOKEN');
    },
  );

  it('returns 401 INVALID_TOKEN for a garbage token', async () => {
    const res = await request(app).get('/auth/me').set('Authorization', 'Bearer not.a.jwt');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('returns 401 TOKEN_EXPIRED for an expired token', async () => {
    const token = await tokenFor();
    const { sub } = jwt.decode(token) as { sub: string };
    const expired = jwt.sign({ exp: Math.floor(Date.now() / 1000) - 60 }, TEST_JWT_SECRET, { subject: sub });

    const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${expired}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('returns 401 for a token signed with a different secret', async () => {
    const token = await tokenFor();
    const { sub } = jwt.decode(token) as { sub: string };
    const forged = jwt.sign({}, 'attacker-secret-that-is-also-32-characters', { subject: sub, expiresIn: 3600 });

    const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${forged}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('returns 401 for an unsigned "alg: none" token', async () => {
    const token = await tokenFor();
    const { sub } = jwt.decode(token) as { sub: string };
    const unsigned = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({ sub, exp: 9999999999 })}.`;

    const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${unsigned}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it("returns 401 when someone edits the token to claim another owner's id", async () => {
    const tokenA = await tokenFor();
    const tokenB = await tokenFor({ ...bakery, email: 'other@bakery.test' });
    const { sub: ownerB } = jwt.decode(tokenB) as { sub: string };
    const [header, , signature] = tokenA.split('.');
    const tampered = `${header}.${base64url({ sub: ownerB, exp: 9999999999 })}.${signature}`;

    const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${tampered}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('returns 401 when the account behind a valid token no longer exists', async () => {
    const token = await tokenFor();
    await prisma.user.deleteMany();

    const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });
});
