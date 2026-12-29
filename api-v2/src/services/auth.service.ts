import jwt from 'jsonwebtoken';
import { AuthForbiddenError, isAllowedDlsuAccount, type GoogleUserInfoPayload } from '../config/auth.js';
import type { User } from '../dtos/user.dto.js';
import { getJwtSecret } from '../middlewares/auth.middleware.js';
import { getUserByUserId, createUser, updateUser } from './user.service.js';

export async function googleAuth2(accessToken: string): Promise<{ jwtString: string; user: User }> {
  const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new AuthForbiddenError('Error on authentication.');
  }

  const payload = (await response.json()) as GoogleUserInfoPayload;

  if (!isAllowedDlsuAccount(payload)) {
    throw new AuthForbiddenError('Only verified @dlsu.edu.ph accounts are allowed.');
  }

  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new AuthForbiddenError('Error on authentication.');
  }

  const userInfo = {
    email: (payload.email as string).trim().toLowerCase(),
    givenName: typeof payload.given_name === 'string' ? payload.given_name : undefined,
    familyName: typeof payload.family_name === 'string' ? payload.family_name : undefined,
    userId: payload.sub,
    pictureUrl: typeof payload.picture === 'string' ? payload.picture : undefined,
  };

  let user = await getUserByUserId(userInfo.userId);

  if (user) {
    user = (await updateUser(user.id, userInfo)) as User;
  } else {
    user = (await createUser(userInfo)) as User;
  }

  if (!user) {
    throw new Error('Failed to persist authenticated user.');
  }

  const jwtString = jwt.sign(
    {
      ...userInfo,
      uid: user.id,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: '14d',
    },
  );

  return { jwtString, user };
}
