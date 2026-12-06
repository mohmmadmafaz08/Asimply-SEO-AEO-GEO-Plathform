// The action table of the search-console function.
import type { ActionContext, ProjectContext } from './access.ts';
import { callbackAction, propertiesAction, selectAction, startAction } from './actions-connect.ts';
import { disconnectAction, refreshInsightsAction, syncAction } from './actions-manage.ts';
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
  }
}

export function runCallback(context: ActionContext, body: Extract<SearchConsoleRequest, { action: 'callback' }>): Promise<Response> {
  return callbackAction(context, body.code, body.state);
}
