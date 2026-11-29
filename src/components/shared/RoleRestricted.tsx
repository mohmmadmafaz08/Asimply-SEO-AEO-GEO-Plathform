import React from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/src/components/ui/tooltip';
import { useAppSession } from '@/src/lib/session';
import { canPerformAction, roleRestrictionTooltip } from '@/src/lib/utils';

export function RoleRestricted({
  requiredRole,
  children,
}: {
  requiredRole: 'editor' | 'admin' | 'owner';
  children: (allowed: boolean) => React.ReactNode;
}) {
  const { user } = useAppSession();
  const allowed = canPerformAction(user?.role, requiredRole);

  if (allowed) {
    return <>{children(true)}</>;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{children(false)}</span>
      </TooltipTrigger>
      <TooltipContent>{roleRestrictionTooltip(requiredRole)}</TooltipContent>
    </Tooltip>
  );
}
