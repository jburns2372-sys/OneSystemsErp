import NextAuth from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { authConfig } from './auth.config';
import { logFullSecurityEvent } from '@/lib/securityLogger';

// Module augmentation to add custom fields to NextAuth Session
declare module 'next-auth' {
  interface User {
    id: string;
    role: string;
    sessionVersion: number;
    mustChangePassword: boolean;
  }
  interface Session {
    user: {
      id: string;
      role: string;
      sessionVersion: number;
      mustChangePassword: boolean;
    };
  }
}

// Module augmentation for JWT
declare module '@auth/core/jwt' {
  interface JWT {
    id: string;
    role: string;
    sessionVersion: number;
    mustChangePassword: boolean;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  session: { strategy: 'jwt' },
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }

        const email = (credentials.email as string).trim();
        const password = credentials.password as string;

        const user = await prisma.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' } },
        });

        if (!user) {
          await logFullSecurityEvent({
            userEmail: email,
            module: 'AUTHENTICATION',
            endpoint: '/api/auth/callback/credentials',
            method: 'POST',
            actionAttempted: 'LOGIN',
            status: 'BLOCKED',
            threatType: 'FAILED_LOGIN',
            threatDetected: 'Login attempt for non-existent account',
            systemResponse: 'Authentication rejected',
            result: 'BLOCKED',
            severity: 'MEDIUM',
            category: 'AUTHENTICATION',
            message: 'Failed login attempt for unrecognized email address.',
            simulated: false,
          }).catch(() => {});
          return null;
        }

        if (user.status !== 'ACTIVE') {
          await logFullSecurityEvent({
            userId: user.id,
            userEmail: user.email || undefined,
            userRole: user.role,
            module: 'AUTHENTICATION',
            endpoint: '/api/auth/callback/credentials',
            method: 'POST',
            actionAttempted: 'LOGIN',
            status: 'BLOCKED',
            threatType: 'INACTIVE_USER_ACCESS',
            threatDetected: `Login attempt by non-active user (${user.status})`,
            systemResponse: 'Authentication rejected (inactive account)',
            result: 'BLOCKED',
            severity: 'HIGH',
            category: 'AUTHENTICATION',
            message: 'Blocked login attempt on inactive or suspended account.',
            simulated: false,
          }).catch(() => {});
          return null;
        }

        if (user.lockedUntil && user.lockedUntil > new Date()) {
          await logFullSecurityEvent({
            userId: user.id,
            userEmail: user.email || undefined,
            userRole: user.role,
            module: 'AUTHENTICATION',
            endpoint: '/api/auth/callback/credentials',
            method: 'POST',
            actionAttempted: 'LOGIN',
            status: 'BLOCKED',
            threatType: 'LOCKED_ACCOUNT_LOGIN',
            threatDetected: 'Login attempt on temporarily locked account',
            systemResponse: 'Authentication rejected (account lock enforced)',
            result: 'BLOCKED',
            severity: 'HIGH',
            category: 'AUTHENTICATION',
            message: 'Blocked login attempt while account lockout is active.',
            simulated: false,
          }).catch(() => {});
          return null;
        }

        // An account awaiting password activation cannot authenticate. Reject it
        // before attempting failed-login writes with the restricted runtime role.
        if (!user.passwordHash) {
          return null;
        }

        const isValid = await bcrypt.compare(password, user.passwordHash);
        if (!isValid) {
          const nextAttempts = (user.failedLoginAttempts || 0) + 1;
          // Persist real FAILED_LOGIN SecurityEvent FIRST (never blocked if User counter update is restricted)
          await logFullSecurityEvent({
            userId: user.id,
            userEmail: user.email || undefined,
            userRole: user.role,
            module: 'AUTHENTICATION',
            endpoint: '/api/auth/callback/credentials',
            method: 'POST',
            actionAttempted: 'LOGIN',
            status: 'BLOCKED',
            threatType: nextAttempts >= 5 ? 'BRUTE_FORCE_SUSPECTED' : 'FAILED_LOGIN',
            threatDetected: nextAttempts >= 5 ? `Repeated failed login attempts (${nextAttempts})` : 'Invalid credentials supplied',
            systemResponse: 'Authentication rejected and failed-login security event persisted',
            result: 'BLOCKED',
            severity: nextAttempts >= 5 ? 'HIGH' : 'MEDIUM',
            category: 'AUTHENTICATION',
            message: `Invalid password supplied for account (attempt #${nextAttempts}).`,
            simulated: false,
          }).catch(() => {});
          await prisma.user
            .update({
              where: { id: user.id },
              data: { failedLoginAttempts: { increment: 1 } },
            })
            .catch(() => {});
          return null;
        }

        // On success, reset failed login attempts (non-blocking if runtime role lacks User UPDATE)
        if ((user.failedLoginAttempts || 0) > 0) {
          await prisma.user
            .update({
              where: { id: user.id },
              data: { failedLoginAttempts: 0 },
            })
            .catch(() => {});
        }

        // Return minimal safe object
        return {
          id: user.id,
          role: user.role,
          sessionVersion: user.sessionVersion || 0,
          mustChangePassword: user.mustChangePassword || false,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.sessionVersion = user.sessionVersion;
        token.mustChangePassword = user.mustChangePassword;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        session.user.sessionVersion = token.sessionVersion as number;
        session.user.mustChangePassword = token.mustChangePassword as boolean;
      }
      return session;
    },
  },
});
