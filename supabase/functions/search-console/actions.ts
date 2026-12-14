// The action table of the search-console function.
import type { ActionContext, ProjectContext } from './access.ts';
import { callbackAction, propertiesAction, selectAction, startAction } from './actions-connect.ts';
import { inspectAction, settingsAction } from './actions-intel.ts';
import { disconnectAction, refreshInsightsAction, syncAction } from './actions-manage.ts';
import { evaluateMonitoringAction, eventStatusAction, monitoringSettingsAction } from './actions-monitor.ts';
import { assessUpdatesAction, recoveryItemAction } from './actions-updates.ts';
import type { SearchConsoleRequest } from './handler.ts';

type ProjectRequest = Exclude<SearchConsoleRequest, { action: 'config' } | { action: 'callback' }>;

export function runProjectAction(context: ProjectContext, body: ProjectRequest): Promise<Response> {
  switch (body.action) {
    case 'start':
      return startAction(context);
    case 'properties':
      return propertiesAction(context);
    case 'select':
      return selectAction(context, body.siteUrl);
    case 'sync':
      return syncAction(context);
    case 'disconnect':
      return disconnectAction(context, body.deleteData);
    case 'refresh_insights':
      return refreshInsightsAction(context);
    case 'inspect':
      return inspectAction(context, body.pageKey, body.force ?? false);
    case 'settings':
      return settingsAction(context, body.thresholds);
    case 'monitoring_settings':
      return monitoringSettingsAction(context, { enabled: body.enabled, frequency: body.frequency, thresholds: body.thresholds });
    case 'event_status':
      return eventStatusAction(context, body.eventId, body.status, body.note);
    case 'evaluate_monitoring':
      return evaluateMonitoringAction(context);
    case 'assess_updates':
      return assessUpdatesAction(context);
    case 'recovery_item':
      return recoveryItemAction(context, { updateId: body.updateId, key: body.key, status: body.status, actionText: body.actionText, note: body.note });
  }
}

export function runCallback(context: ActionContext, body: Extract<SearchConsoleRequest, { action: 'callback' }>): Promise<Response> {
  return callbackAction(context, body.code, body.state);
}
