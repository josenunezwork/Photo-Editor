/**
 * Every module the Ask host fetches while a person uses it. Imported here, they load with the test file, where no clock
 * runs; left to the first press, about 570 modules load inside the test's own waits and a busy machine outlasts them.
 * Add the module a new `import()` in the host loads. `vi.mock` still replaces any of them.
 */
import '@/automationRuntime/generalImage/generalImageFollowupController';
import '@/automationRuntime/generalImage/generalImageProgramTask';
import '@/automationRuntime/generalImage/generalImageTaskController';
import '@/lib/automation/generalImage/client';
import '@/lib/automation/generalImage/localFrameRunner';
import '@/lib/automation/project/context/contextNotesStore';
import '@/lib/automation/project/record/projectRecordHandle';
import '@/tools/sureStraighten';
import '@/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay';
import '@/ui/automation/agentRun/creative/partner/area/AskAreaPhotoTag';
import '@/ui/automation/agentRun/creative/partner/AskBeforePreview';
import '@/ui/automation/agentRun/creative/partner/AskCropDraftOverlay';
import '@/ui/automation/agentRun/creative/partner/AskKeptPill';
import '@/ui/automation/agentRun/creative/partner/AskReferencePill';
import '@/ui/automation/agentRun/creative/partner/AskRefineRow';
import '@/ui/automation/agentRun/creative/partner/AskSetDiscardDialog';
import '@/ui/automation/agentRun/creative/partner/askSetEngineCanvas';
import '@/ui/automation/agentRun/creative/partner/AskSetRuntime';
import '@/ui/automation/agentRun/creative/partner/AskSetScopeLine';
import '@/ui/automation/agentRun/creative/partner/AskSetSheet';
import '@/ui/automation/agentRun/creative/partner/AskSetStartingPoints';
import '@/ui/automation/agentRun/creative/partner/AskVersionsStrip';
import '@/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter';
import '@/ui/automation/agentRun/creative/partner/demonstration/DemonstrationHistoryPanel';
import '@/ui/automation/agentRun/creative/partner/regions/ProtectedAreaControls';
import '@/ui/automation/agentRun/creative/partner/regions/RegionReviewPanel';
import '@/ui/automation/agentRun/creative/partner/series/SeriesWorkspace';
import '@/ui/automation/agentRun/generalImage/EngineDoor';
import '@/ui/automation/agentRun/generalImage/GeneralImageTaskHost';
import '@/ui/canvas/agent/partner/askSetWorkerOps';
import '@/ui/projects/project-methods-lazy/projectContextSceneCopy';
import '@/ui/projects/project-methods-lazy/projectContextSources';
