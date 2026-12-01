import type { AiToolSpec } from '@shared/ai'

const str = (description: string): Record<string, unknown> => ({ type: 'string', description })

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): AiToolSpec {
  return { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } }
}

/** Tools that change nothing; they run without asking. */
export const READ_ONLY_TOOLS = new Set(['list_projects', 'list_files', 'read_file', 'search_in_files', 'get_editor_context', 'read_api_doc'])

/** The tools the model may call. Every one maps onto an interface of the script library or the test runner. */
export const AI_TOOLS: AiToolSpec[] = [
  tool('list_projects', 'List the script projects of the workspace with their entry file and description.', {}),
  tool('list_files', 'List the files and folders of a project (paths relative to the project).', {
    project: str('Project name')
  }, ['project']),
  tool('read_file', 'Read a file of a project. Returns the text as the editor currently shows it (including unsaved edits). Use start_line and end_line for a part of a large file.', {
    project: str('Project name'),
    path: str('Path relative to the project, e.g. src/main.js'),
    start_line: { type: 'integer', description: '1 based first line (optional)' },
    end_line: { type: 'integer', description: '1 based last line, inclusive (optional)' }
  }, ['project', 'path']),
  tool('search_in_files', 'Search the text of all files of a project. Returns matching lines with file and line number.', {
    project: str('Project name'),
    query: str('Text to look for'),
    regex: { type: 'boolean', description: 'Treat query as a regular expression' },
    case_sensitive: { type: 'boolean', description: 'Match case (default false)' }
  }, ['project', 'query']),
  tool('get_editor_context', 'What the user is looking at: active file, cursor, selected text, editor problems (syntax errors), open files with unsaved changes, selected device.', {}),
  tool('read_api_doc', 'Read the reference of the script engine API (jsrunner). Call without section for the list of sections. Check it before using a module you are not sure about.', {
    section: str('Section name, e.g. images, device, app, automator, files, http')
  }),
  tool('write_file', 'Create a file or replace its whole content. The user reviews a diff and may reject it. Prefer edit_file for small changes to an existing file.', {
    project: str('Project name'),
    path: str('Path relative to the project (.js, .json, .yaml, .yml, .txt)'),
    content: str('The complete new text of the file')
  }, ['project', 'path', 'content']),
  tool('edit_file', 'Replace one exact piece of text in an existing file. old_string must match exactly and be unique unless replace_all is set. The user reviews a diff and may reject it.', {
    project: str('Project name'),
    path: str('Path relative to the project'),
    old_string: str('Exact text to replace, with enough surrounding lines to be unique'),
    new_string: str('Replacement text'),
    replace_all: { type: 'boolean', description: 'Replace every occurrence' }
  }, ['project', 'path', 'old_string', 'new_string']),
  tool('create_project', 'Create a new, empty script project (it gets a project.json with entry src/main.js, but not the file itself: create it with write_file).', {
    name: str('Project name: letters, digits, dot, dash, underscore')
  }, ['name']),
  tool('create_folder', 'Create a folder inside a project (the parent folder must exist).', {
    project: str('Project name'),
    path: str('Folder path relative to the project')
  }, ['project', 'path']),
  tool('rename_path', 'Rename or move a file or folder inside a project. The user has to confirm.', {
    project: str('Project name'),
    from: str('Current path'),
    to: str('New path')
  }, ['project', 'from', 'to']),
  tool('delete_path', 'Delete a file or folder of a project. The user has to confirm.', {
    project: str('Project name'),
    path: str('Path relative to the project')
  }, ['project', 'path']),
  tool('run_script', 'Run a script of the project on the device chosen in the editor and return the result and the log lines it printed (console output, errors with line numbers). Unsaved edits of the project are saved first. Ends when the script ends.', {
    project: str('Project name (default: the project being edited)'),
    entry: str('Script path relative to the project (default: the active .js file, or the project entry)')
  }),
  tool('stop_script', 'Stop the script that run_script started.', {})
]
