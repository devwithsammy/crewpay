import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { env } from '../config/env';
import { RateLimit, User, type UserRow } from '../db/models';
import { AppError, conflict, isDuplicateKey, unauthorized } from '../http/errors';
import type { Actor } from './context';
import { hashPassword, verifyPassword } from './crypto';
import { email, text } from './validation';

export const SESSION_DAYS = 7;
const secret = () => new TextEncoder().encode(env().JWT_SECRET);

export const registerInput = z.object({
  name: text(100),
  email,
  password: z.string().min(10, 'Use at least 10 characters').max(200),
});
export const loginInput = z.object({ email, password: z.string().min(1).max(200) });
export const profileInput = z.object({ name: text(100) });

const publicUser = (user: UserRow): Actor => ({ id: String(user._id), name: user.name, email: user.email });

const issue = (user: UserRow) =>
  new SignJWT({ v: user.tokenVersion })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(String(user._id))
    .setIssuedAt().setExpirationTime(`${SESSION_DAYS}d`).sign(secret());

/** Fixed-window limiter in MongoDB, so it also holds across several backend instances. */
export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  const window = Math.floor(Date.now() / (windowSeconds * 1000));
  const bucket = `${key}:${window}`;
  const bump = () => RateLimit.findOneAndUpdate(
    { key: bucket },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowSeconds * 1000) } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  const row = await bump().catch((error) => {
    if (isDuplicateKey(error)) return bump();
    throw error;
  });
  if (row && row.count > limit) throw new AppError(429, 'rate_limited', 'Too many attempts. Please wait a few minutes and try again.');
}

export async function register(input: z.infer<typeof registerInput>) {
  try {
    const { password, ...rest } = input;
    const user = (await User.create({ ...rest, passwordHash: await hashPassword(password) })).toObject() as UserRow;
    return { user: publicUser(user), token: await issue(user) };
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('An account with this email already exists. Sign in instead.', 'email_taken');
    throw error;
  }
}

let decoy: Promise<string> | undefined;

export async function login(input: z.infer<typeof loginInput>) {
  const user = await User.findOne({ email: input.email }).lean() as UserRow | null;
  // Always do the work, so response time does not reveal which emails have accounts.
  const valid = await verifyPassword(input.password, user?.passwordHash ?? await (decoy ??= hashPassword('decoy')));
  if (!user || !valid) throw unauthorized('That email and password do not match.');
  return { user: publicUser(user), token: await issue(user) };
}

export async function authenticate(token: string | undefined): Promise<Actor> {
  if (!token) throw unauthorized();
  const payload = await jwtVerify(token, secret(), { algorithms: ['HS256'] }).then((result) => result.payload, () => null);
  const user = payload?.sub ? await User.findById(payload.sub).lean() as UserRow | null : null;
  if (!user || user.tokenVersion !== payload?.v) throw unauthorized('Your session has ended. Please sign in again.');
  return publicUser(user);
}

/** Ends every session for this person, on all devices. */
export const logoutEverywhere = (actor: Actor) => User.updateOne({ _id: actor.id }, { $inc: { tokenVersion: 1 } });

export async function updateProfile(actor: Actor, input: z.infer<typeof profileInput>) {
  await User.updateOne({ _id: actor.id }, input);
  return { ...actor, ...input };
}
