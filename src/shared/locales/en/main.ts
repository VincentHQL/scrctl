import type zhCN from '../zh-CN/main.ts'

const main: typeof zhCN = {
  schedule: {
    invalidAt: 'Set a valid run time',
    invalidInterval: 'The interval must be a whole number between 1 minute and 7 days',
    invalidDaily: 'Set a valid daily run time',
    unknownKind: 'Unknown schedule type',
    once: 'Once',
    onceAt: 'Once · {date}',
    every: 'Every {n} min',
    daily: 'Daily {time}',
    manualOnly: 'Manual only'
  },
  address: {
    overLimit: '{n} address over the limit of {max} devices | {n} addresses over the limit of {max} devices'
  },
  page: {
    tasks: 'Task scheduler',
    scripts: 'Script library'
  },
  dialog: {
    importProject: 'Import project folder',
    importFiles: 'Import script files',
    scriptFiles: 'Script files',
    pickExport: 'Choose export location',
    exportHere: 'Export here',
    pickWorkspace: 'Choose script library workspace',
    useWorkspace: 'Use this folder',
    exportLog: 'Export log',
    textFiles: 'Text'
  },
  encoder: {
    pushFailed: 'Could not push scrcpy-server',
    noList: 'The device returned no encoder list'
  },
  script: {
    notFile: 'Not a file',
    tooLarge: 'File is too large',
    fileExists: 'File already exists',
    folderExists: 'Folder already exists',
    parentMissing: 'Parent folder does not exist',
    projectExists: 'Project already exists',
    moveIntoSelf: 'Cannot move into itself',
    targetExists: 'Target already exists',
    cantDeleteRoot: 'Cannot delete the project root',
    notProject: 'Not a project',
    pickFolder: 'Choose a folder',
    importInsideLibrary: 'Cannot import a folder inside the project library',
    noScriptsToImport: 'No script files to import (js, json, yaml and txt are supported)',
    noFilesToImport: 'No files to import (js, json, yaml and txt are supported, up to 512 KB each)',
    exportOutsideLibrary: 'Choose a folder outside the project library',
    tooManyNames: 'Too many name conflicts',
    outOfBounds: 'Path is out of bounds',
    noSymlink: 'Symbolic links are not allowed',
    invalidPath: 'Invalid path',
    invalidName: 'Invalid name: {name}',
    extensionsOnly: 'Only js, json, yaml and txt files are supported',
    noWorkspace: 'No script library workspace is set yet',
    workspaceMissing: 'The workspace folder no longer exists, choose it again',
    notDirectory: 'The selected path is not a folder'
  },
  demo: {
    task1: 'Lead generation v2.1',
    task2: 'Data collection helper',
    task3: 'Auto reply to messages',
    task4: 'Account warm-up browsing',
    task5: 'New device acceptance script',
    keyword1: 'food',
    keyword2: 'shop visit'
  },
  taskCheck: {
    nameRequired: 'Enter a task name',
    nameTooLong: 'The task name cannot exceed {max} characters',
    pickProject: 'Choose a script project',
    badEntry: 'The entry file must be a .js file inside the project',
    argsTooLong: 'The run arguments are too long',
    argsNotObject: 'The run arguments must be a JSON object',
    pickGroup: 'Choose a device group',
    badDeviceList: 'The device list is invalid',
    noDevice: 'Choose at least one device',
    tooManyDevices: 'A task can have at most {max} devices',
    pickTarget: 'Choose the target devices',
    pickSchedule: 'Choose a schedule type',
    badTimeout: 'The timeout is invalid',
    badRetries: 'The retry count must be between 0 and 3'
  },
  taskMgr: {
    notFound: 'The task does not exist',
    manualNoSchedule: 'A manual task has no schedule',
    scriptMissing: 'Script does not exist: {path}',
    noRunnableDevices: 'There are no devices to run on',
    alreadyRunning: 'Already running this task',
    deviceBusy: 'A script is already running on this device',
    allAlreadyRunning: 'This task is already running on the chosen devices',
    noFailedDevices: 'There are no failed devices',
    retryN: 'Retry {n}',
    runFailed: 'Run failed: {result}',
    cancelledQueue: 'Removed from the queue',
    stoppedManually: 'Stopped manually',
    timeout: 'Timed out after {time}',
    timeoutMinutes: '{n} min',
    timeoutSeconds: '{n} s',
    deviceOffline: 'Device offline',
    noOnlineTargets: 'No target device is online, skipped this time',
    stateLine: '{state}: {result}',
    copyName: '{name} (copy)'
  },
  runner: {
    unavailable: 'The script engine is not connected yet, so scripts cannot run on devices. You can still create and save tasks.',
    simulated: 'Demo mode: runs are simulated and no script is executed on a device.',
    pushing: 'Pushing the runner and the script',
    starting: 'Starting {path}',
    scriptStarted: 'Script started, arguments {args}',
    controlMissingLog: 'Target control not found, the script threw an exception',
    scriptThrew: 'The script threw an exception: target control not found',
    processed: 'Processed {step}/{total}',
    retryWait: 'Control not found, retrying in 1.5s',
    scriptEnded: 'Script ended: completed {total}/{total}',
    completed: 'Completed {total}/{total}',
    jarMissing: 'The script engine file (resources/jsrunner) is missing, run npm run build:jsrunner first.',
    projectMissing: 'Script project {project} was not found',
    stepPrepare: 'Preparing the device folder',
    stepEngine: 'Pushing the script engine',
    stepProject: 'Pushing the script project',
    stepArguments: 'Pushing the task arguments',
    pushFailed: '{step} failed: {error}',
    deviceBusy: 'A script engine is already running on this device',
    finished: 'Script finished',
    scriptFailed: 'Script error: {error}',
    configError: 'Project configuration error: {error}',
    noDetail: 'no details',
    exitCode: 'The script exited abnormally with code {code}',
    noExit: 'The script engine ended unexpectedly: {detail}',
    noExitPlain: 'The script engine ended unexpectedly without a final message (the device may have disconnected)'
  }
}

export default main
