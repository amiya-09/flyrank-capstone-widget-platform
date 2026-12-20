import type { Express } from 'express';
import request from 'supertest';

export interface TestOwner {
  id: string;
  token: string;
  auth: { Authorization: string };
}

// Signs up a new owner through the real API and returns their id and token.
export async function registerOwner(app: Express, email: string, companyName = 'Test Co'): Promise<TestOwner> {
  const res = await request(app)
    .post('/auth/register')
    .send({ email, password: 'correct-horse-battery', companyName });
  if (res.status !== 201) {
    throw new Error(`registerOwner failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { id: res.body.owner.id, token: res.body.token, auth: { Authorization: `Bearer ${res.body.token}` } };
}
