import { PROJECT_MANAGEMENT_SCHEMAS } from '@/lib/automation/recipe/projectManagement';

/**
 * The complete set of canonical manifest tools the adapter can turn into a
 * visible Agent Command. Keeping this explicit makes manifest additions fail
 * contract validation until they gain a browser transport.
 */
export const AUTOMATION_TOOL_CALL_CONVERTER_TOOL_NAMES = [
  ...Object.keys(PROJECT_MANAGEMENT_SCHEMAS).map(command => 'gimpshop.' + command.replaceAll('-', '_')),
  'gimpshop.get_status',
  'gimpshop.list_editor_commands',
  'gimpshop.preview_editor_command',
  'gimpshop.run_editor_command',
  'gimpshop.get_creative_brief_example',
  'gimpshop.plan_creative_brief',
  'gimpshop.list_task_packs',
  'gimpshop.get_task_pack_command',
  'gimpshop.run_task_pack',
  'gimpshop.create_blank_document',
  'gimpshop.create_and_apply_recipe',
  'gimpshop.create_and_apply_recipe_variant_queue',
  'gimpshop.validate_recipe',
  'gimpshop.import_recipe',
  'gimpshop.apply_recipe',
  'gimpshop.apply_photo_action',
  'gimpshop.apply_recipe_with_variables',
  'gimpshop.apply_recipe_variant_queue',
  'gimpshop.run_project_batch',
] as const;
