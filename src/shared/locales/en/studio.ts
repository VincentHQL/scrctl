import type zhCN from '../zh-CN/studio.ts'

const studio: typeof zhCN = {
  studio: {
    openFromLeft: 'Open a file from the left',
    plainText: 'Plain text',
    noFileOpen: 'No file open',
    syntaxError: 'Syntax error',
    closeUnsavedTitle: 'Close unsaved file',
    closeUnsavedMessage: '{name} has unsaved changes that will be lost.',
    saveFirstTitle: 'Save changes',
    saveFirstMessage:
      '{project} has {n} unsaved file. Save it before you {action}? | {project} has {n} unsaved files. Save them before you {action}?',
    saveFirstAction: {
      copy: 'copy',
      export: 'export'
    },
    leaveTitle: 'Back to the project list',
    leaveMessage: '{project} has {n} unsaved file, going back discards the changes. | {project} has {n} unsaved files, going back discards the changes.',
    workspace: {
      label: 'Workspace',
      promptTitle: 'Choose the script library workspace first',
      promptDesc: 'The script library reads its projects from a workspace folder. Once chosen, the projects in it (folders with a project.json) are listed here.',
      choose: 'Choose workspace folder',
      change: 'Change workspace',
      settingsHint: 'You can change it later under Settings > Storage & backup.',
      changed: 'The workspace changed, open files were closed'
    },
    picker: {
      title: 'Projects',
      count: '{n} project | {n} projects',
      search: 'Search projects...',
      refresh: 'Rescan',
      empty: 'There are no projects in the workspace yet',
      emptyHint: 'Create a project or import an existing folder. Only first-level folders that contain a project.json count as projects.',
      noMatch: 'No matching projects',
      entry: 'Entry {entry}',
      noDescription: 'No description',
      open: 'Open project',
      loadFailed: 'Could not read the workspace'
    },
    activity: {
      explorer: 'Explorer',
      search: 'Search files',
      docs: 'Engine API reference'
    },
    assistant: {
      title: 'AI script assistant',
      intro: 'Describe the script you want to write or change. The assistant has no model yet, so sending only leaves a notice.',
      placeholder: 'Describe the script you want to write or change...',
      prompt1: 'Generate a swipe',
      prompt2: 'Add a wait',
      prompt3: 'Explain this file',
      prompt4: 'Check for syntax problems'
    },
    console: {
      problems: 'Problems',
      output: 'Output',
      debug: 'Debug console',
      terminal: 'Terminal',
      autoScroll: 'Auto scroll',
      clear: 'Clear',
      restore: 'Restore panel',
      maximize: 'Maximize panel',
      closePanel: 'Close panel',
      noProblems: 'No problems',
      noLogs: 'No log yet'
    },
    terminal: {
      noDevice: 'No device selected. Choose a device at the top right to open its shell.',
      offline: 'Device {device} is not online (state: {state}), so its shell cannot be opened.',
      failed: 'Could not open the shell: {reason}',
      superseded: 'Another shell was opened meanwhile',
      connecting: 'Connecting to {device}...',
      ended: '[Shell closed. Press Enter to reconnect]',
      retry: 'Reconnect'
    },
    docs: {
      title: 'Engine API',
      notice: 'The script engine is not connected yet. These are the planned interfaces and cannot be called for now.',
      tap: 'Tap a coordinate on the screen',
      swipe: 'Swipe from one point to another',
      key: 'Send a key, such as home or back',
      text: 'Type some text',
      findText: 'Look for keywords in the text on screen',
      sleep: 'Wait for some milliseconds'
    },
    tabs: {
      unsaved: 'Unsaved',
      saveAll: 'Save all',
      saveAllLabel: 'Save all'
    },
    explorer: {
      needProject: 'Create a project first',
      newProject: 'New project',
      newFile: 'New file',
      newFolder: 'New folder',
      importProjectTitle: 'Import a project folder',
      importFilesTitle: 'Import files into the current project',
      importFolder: 'Import folder',
      importSkipped: ', {n} skipped (unsupported type or too large)',
      importSummary: '{what}, {n} file in total{skipped} | {what}, {n} files in total{skipped}',
      importedProject: 'Imported project {name}',
      importedTo: 'Imported into {project}',
      renameProject: 'Rename project',
      duplicateProject: 'Duplicate project',
      exportProject: 'Export project',
      deleteProject: 'Delete project',
      deleteProjectMessage: 'Delete project {name} and all its files? This cannot be undone.',
      copiedAs: 'Copied as {name}',
      exportedTo: 'Exported to {path}',
      openEditors: 'Open editors',
      noOpenFiles: 'No files open',
      current: 'Current',
      emptyProject: 'Empty project',
      noProjects: 'No projects yet'
    },
    tree: {
      renameFolder: 'Rename folder',
      renameFile: 'Rename file',
      deleteMessage: 'Delete {path}? This cannot be undone.'
    },
    search: {
      title: 'Search',
      placeholder: 'Filter by file name...',
      noMatch: 'No matching files'
    },
    status: {
      draft: 'Local draft',
      errors: '{n} error | {n} errors',
      warnings: '{n} warning | {n} warnings',
      position: 'Ln {line}, Col {col}',
      spaces: 'Spaces: {n}'
    },
    title: {
      switchProject: 'Switch project',
      pickDevice: 'Pick a device',
      needDevice: 'Pick a device first',
      toggleLeft: 'Toggle sidebar',
      toggleBottom: 'Toggle bottom panel',
      toggleRight: 'Toggle AI assistant',
      noDevices: 'No devices',
      runTest: 'Send test run',
      stopTest: 'Stop test'
    },
    log: {
      saved: 'Saved {path}',
      projectCreated: 'Created project {name}',
      created: 'Created {path}',
      folderCreated: 'Created folder {path}',
      renamed: 'Renamed {from} → {to}',
      deleted: 'Deleted {path}',
      projectDeleted: 'Deleted project {name}',
      projectRenamed: 'Renamed project {from} → {to}',
      projectCopied: 'Copied project {from} → {to}',
      projectImported: 'Imported project {name} ({n} file, {skipped} skipped) | Imported project {name} ({n} files, {skipped} skipped)',
      filesImported: 'Imported {n} file into {project}, {skipped} skipped | Imported {n} files into {project}, {skipped} skipped',
      projectExported: 'Exported project {name} → {path}',
      testDispatch: 'Sending the test run to {device}, script {file}',
      engineMissing: 'The script engine is not connected yet, so nothing actually ran.',
      noEntry: 'Nothing to run. Open a .js file, or set entry in project.json.',
      badDevice: 'Invalid device',
      testBusy: 'A test run is already going',
      deviceBusy: 'A script is already running on this device',
      testStopped: 'Test stopped',
      testDone: 'Test finished: {result}',
      testFailed: 'Test failed: {result}'
    }
  }
}

export default studio
