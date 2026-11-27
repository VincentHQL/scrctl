/** Script studio: explorer, editor, console, status bar. */
export default {
  studio: {
    openFromLeft: '从左侧打开一个文件',
    plainText: '纯文本',
    noFileOpen: '未打开文件',
    syntaxError: '语法错误',
    closeUnsavedTitle: '关闭未保存的文件',
    closeUnsavedMessage: '{name} 有未保存的修改,关闭后会丢失。',
    saveFirstTitle: '保存修改',
    saveFirstMessage: '{project} 有 {n} 个文件未保存,先保存再{action}?',
    saveFirstAction: {
      copy: '复制',
      export: '导出'
    },
    leaveTitle: '返回项目列表',
    leaveMessage: '{project} 有 {n} 个文件未保存,返回后修改会丢失。',
    workspace: {
      label: '工作区',
      promptTitle: '先选择脚本库工作区',
      promptDesc: '脚本库从一个工作区文件夹里读取项目。选好之后,这里会列出工作区下包含 project.json 的项目。',
      choose: '选择工作区文件夹',
      change: '更换工作区',
      settingsHint: '以后也可以在 设置 > 存储与备份 里修改。',
      changed: '工作区已更改,已关闭打开的文件'
    },
    picker: {
      title: '项目',
      count: '{n} 个项目',
      search: '搜索项目...',
      refresh: '重新扫描',
      empty: '工作区里还没有项目',
      emptyHint: '新建一个工程,或导入已有的文件夹。只有包含 project.json 的一级子目录才会被识别为项目。',
      noMatch: '没有匹配的项目',
      entry: '入口 {entry}',
      noDescription: '没有描述',
      open: '打开项目',
      loadFailed: '读取工作区失败'
    },
    activity: {
      explorer: '资源管理器',
      search: '搜索文件',
      docs: '引擎 API 说明'
    },
    assistant: {
      title: 'AI 脚本助手',
      intro: '描述想编写或调整的脚本。助手还没有接上模型,发送后只会留下提示。',
      placeholder: '描述想编写或调整的脚本...',
      prompt1: '生成一段滑动',
      prompt2: '加上等待',
      prompt3: '解释当前文件',
      prompt4: '检查语法问题'
    },
    console: {
      problems: '问题',
      output: '输出',
      debug: '调试控制台',
      terminal: '终端',
      autoScroll: '自动滚动',
      clear: '清空',
      restore: '还原面板',
      maximize: '最大化面板',
      closePanel: '关闭面板',
      noProblems: '没有问题',
      noLogs: '还没有日志'
    },
    terminal: {
      noDevice: '没有选择设备。请先在右上角选择一台设备,再打开它的 shell。',
      offline: '设备 {device} 不在线(状态:{state}),无法打开 shell。',
      failed: '无法打开 shell:{reason}',
      superseded: '已经打开了另一个 shell',
      connecting: '正在连接 {device}...',
      ended: '[shell 已断开,按回车重新连接]',
      retry: '重新连接'
    },
    docs: {
      title: '引擎 API',
      notice: '脚本引擎尚未接入。下面是计划中的接口,现在还不能调用。',
      tap: '点击屏幕上的坐标',
      swipe: '从一点滑到另一点',
      key: '发送按键,例如 home、back',
      text: '输入一段文本',
      findText: '在画面文字里查找关键词',
      sleep: '等待若干毫秒'
    },
    tabs: {
      unsaved: '未保存',
      saveAll: '保存全部',
      saveAllLabel: '全部保存'
    },
    explorer: {
      needProject: '先新建一个工程',
      newProject: '新建工程',
      newFile: '新建文件',
      newFolder: '新建文件夹',
      importProjectTitle: '导入工程文件夹',
      importFilesTitle: '导入文件到当前工程',
      importFolder: '导入文件夹',
      importSkipped: ',跳过 {n} 项(不支持的类型或过大)',
      importSummary: '{what},共 {n} 个文件{skipped}',
      importedProject: '已导入工程 {name}',
      importedTo: '已导入到 {project}',
      renameProject: '重命名工程',
      duplicateProject: '复制工程',
      exportProject: '导出工程',
      deleteProject: '删除工程',
      deleteProjectMessage: '删除工程 {name} 及其全部文件?这个操作不能撤销。',
      copiedAs: '已复制为 {name}',
      exportedTo: '已导出到 {path}',
      openEditors: '打开的编辑器',
      noOpenFiles: '还没有打开文件',
      current: '当前',
      emptyProject: '空工程',
      noProjects: '还没有工程'
    },
    tree: {
      renameFolder: '重命名文件夹',
      renameFile: '重命名文件',
      deleteMessage: '删除 {path}?这个操作不能撤销。'
    },
    search: {
      title: '搜索',
      placeholder: '按文件名过滤...',
      noMatch: '没有匹配的文件'
    },
    status: {
      draft: '本地草稿',
      errors: '{n} 错误',
      warnings: '{n} 警告',
      position: '行 {line}, 列 {col}',
      spaces: '空格: {n}'
    },
    title: {
      switchProject: '切换项目',
      pickDevice: '选择设备',
      needDevice: '请先选择一台设备',
      toggleLeft: '切换侧边栏',
      toggleBottom: '切换底部面板',
      toggleRight: '切换 AI 助手',
      noDevices: '没有设备',
      runTest: '下发测试运行',
      stopTest: '停止测试'
    },
    log: {
      saved: '已保存 {path}',
      projectCreated: '已新建工程 {name}',
      created: '已新建 {path}',
      folderCreated: '已新建文件夹 {path}',
      renamed: '已重命名 {from} → {to}',
      deleted: '已删除 {path}',
      projectDeleted: '已删除工程 {name}',
      projectRenamed: '已重命名工程 {from} → {to}',
      projectCopied: '已复制工程 {from} → {to}',
      projectImported: '已导入工程 {name}({n} 个文件,跳过 {skipped} 项)',
      filesImported: '已向 {project} 导入 {n} 个文件,跳过 {skipped} 项',
      projectExported: '已导出工程 {name} → {path}',
      testDispatch: '正在下发测试任务到 {device},脚本 {file}',
      engineMissing: '脚本引擎尚未接入,这次没有实际执行。',
      noEntry: '没有可运行的脚本。打开一个 .js 文件,或在 project.json 里设置 entry。',
      badDevice: '设备无效',
      testBusy: '已有一次测试在运行',
      deviceBusy: '该设备上已有脚本在运行',
      testStopped: '测试已停止',
      testDone: '测试结束:{result}',
      testFailed: '测试失败:{result}'
    }
  }
}
