// Staff (super admin / admin / manager) authentication for routes outside the
// original v1 API: the app-version switch and the v2 admin console. Same rules
// as v1: a valid signed token whose user still exists with the same role.
import type { NextFunction, Request, Response } from 'express';
import { type SessionUser, type UserRole, verifyToken } from './auth';
import { describeDbError, findUserById, isDbConfigured } from './db';

export async function authenticateStaff(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const session = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
  if (!session) {
    return res.status(401).json({ error: 'Your session has expired. Please sign in again.', code: 'UNAUTHORIZED' });
  }
  if (isDbConfigured()) {
    try {
      const user = await findUserById(session.id);
      if (!user || user.role !== session.role) {
        return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.', code: 'UNAUTHORIZED' });
      }
    } catch (err) {
      return res.status(503).json({ error: `Database unavailable: ${describeDbError(err)}`, code: 'DB_UNAVAILABLE' });
    }
  }
  res.locals.staff = session;
  next();
}

export const requireStaffRole =
  (...roles: UserRole[]) =>
  (_req: Request, res: Response, next: NextFunction) => {
    const staff = res.locals.staff as SessionUser | undefined;
    if (!staff || !roles.includes(staff.role)) {
      return res.status(403).json({ error: 'You do not have permission to do that.', code: 'FORBIDDEN' });
    }
    next();
  };
