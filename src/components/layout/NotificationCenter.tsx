import { Bell } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/src/components/ui/popover';

// There is no notification service yet, so this shows an honest empty state
// instead of locally generated items.
export function NotificationCenter() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Notifications" className="h-8 w-8">
          <Bell className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b border-[var(--border)] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--text-primary)]">
          Notifications
        </div>
        <div className="px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">No notifications</p>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">
            Workspace notifications are not available yet.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
