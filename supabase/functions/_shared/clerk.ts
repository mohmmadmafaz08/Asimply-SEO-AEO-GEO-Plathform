import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5.10.0';

export interface ClerkIdentity {
  subject: string;
}

/** The server is missing Clerk settings: a server fault, not a client authentication failure. */
export class ClerkConfigurationError extends Error {
  constructor() {
    super('Clerk verification is not configured');
    this.name = 'ClerkConfigurationError';
  }
}

export async function verifyClerkRequest(request: Request): Promise<ClerkIdentity> {
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) {
    throw new Error('Missing Clerk bearer token');
  }

  const issuer = Deno.env.get('CLERK_JWT_ISSUER');
  const jwksUrl = Deno.env.get('CLERK_JWKS_URL');
  if (!issuer || !jwksUrl) {
    throw new ClerkConfigurationError();
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('Missing Clerk bearer token');
  }

  try {
    const jwks = createRemoteJWKSet(new URL(jwksUrl));
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      algorithms: ['RS256'],
    });
    const subject = payload.sub?.trim();
    if (!subject) {
      throw new Error('Missing token subject');
    }
    return { subject };
  } catch (error) {
    throw new Error(
      error instanceof Error ? `Invalid Clerk token: ${error.message}` : 'Invalid Clerk token',
    );
  }
}
