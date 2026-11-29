import { ModuleUnavailable } from '@/src/features/workspace/ModuleUnavailable';
import type { UnavailableModuleId } from '@/src/features/workspace/modules';
export default function ModulePage({ moduleId }: { moduleId: UnavailableModuleId }) {
  return <ModuleUnavailable moduleId={moduleId} />;
}
