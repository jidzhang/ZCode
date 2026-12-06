// Windows 原生终端 TUI 乱码修复(2026-12-06):
// opentui 的 Zig 原生渲染器直接向控制台句柄写 UTF-8 字节,不走 Node 的
// process.stdout(libuv WriteConsoleW 路径,不受控制台代码页影响)。中文
// Windows 控制台默认输出代码页为 GBK(936),UTF-8 字节按 GBK 配对误解码:
// 中文显示为"锛?"类乱码;且 UTF-8 尾字节(如 U+FF1A 的 0x9A)恰好是合法
// GBK 前导字节,会把紧随其后的 ESC(0x1B)配对吞掉,解码器输出 '?' 后剩余
// 序列按字面打印。回归证据:ConPTY 探针(.scratch/tui-pty-probe.mjs)在修复前
// 抓到 356 处 `?[0m` 字面残片,修复后为 0;用户实机截图同症状。
// 修复:TUI 启动前把输出/输入代码页切到 65001(UTF-8),并给 stdout 开启
// ENABLE_VIRTUAL_TERMINAL_PROCESSING(普通 conhost 无 WT 时颜色才可用),
// 进程退出时恢复原代码页。仅 win32 且 stdout 为 TTY 时执行,headless/管道
// 零开销;koffi 是 CLI 发布依赖,macOS/Linux 分支根本不会触发动态加载。

const utf8CodePage = 65001;
const enableVirtualTerminalProcessing = 0x0004;
const stdOutputHandleId = -11;

export const shouldPrepareWindowsConsole = (platform: string, stdoutIsTty: boolean): boolean =>
  platform === "win32" && stdoutIsTty;

// 保留既有控制台模式标志,仅追加 VT 处理位。
export const mergeVirtualTerminalMode = (currentMode: number): number =>
  currentMode | enableVirtualTerminalProcessing;

type Kernel32Bindings = {
  getConsoleOutputCp: () => number;
  setConsoleOutputCp: (codePage: number) => number;
  getConsoleCp: () => number;
  setConsoleCp: (codePage: number) => number;
  getStdHandle: (handleId: number) => unknown;
  getConsoleMode: (handle: unknown, mode: number[]) => number;
  setConsoleMode: (handle: unknown, mode: number) => number;
};

const loadKernel32 = async (): Promise<Kernel32Bindings> => {
  // koffi 是 CJS 包,cjs-module-lexer 探不出命名导出,ESM namespace 只有
  // default——与 windows-job-object.ts 的互操作写法保持一致。
  const koffiModule = await import("koffi");
  const koffi = ("default" in koffiModule ? koffiModule.default : koffiModule) as {
    load: (name: string) => {
      func: (name: string, returnType: string, parameterTypes?: string[]) => unknown;
    };
  };
  const library = koffi.load("kernel32.dll");
  // koffi 2.15.6 的 func(name, ret) 两参形式会被重载解析当成原型串,"Unknown or
  // invalid type name"——参数类型数组(含无参函数的空数组)必须显式传。
  const bind =
    (name: string, returnType: string, parameterTypes: string[]) =>
    (...args: unknown[]): unknown =>
      (library.func(name, returnType, parameterTypes) as (...args: unknown[]) => unknown)(...args);
  return {
    getConsoleOutputCp: bind("GetConsoleOutputCP", "uint32", []),
    setConsoleOutputCp: bind("SetConsoleOutputCP", "int", ["uint32"]),
    getConsoleCp: bind("GetConsoleCP", "uint32", []),
    setConsoleCp: bind("SetConsoleCP", "int", ["uint32"]),
    getStdHandle: bind("GetStdHandle", "void *", ["uint32"]),
    getConsoleMode: bind("GetConsoleMode", "int", ["void *", "uint32 *"]),
    setConsoleMode: bind("SetConsoleMode", "int", ["void *", "uint32"]),
  };
};

let preparePromise: Promise<void> | undefined;

export const prepareWindowsTuiConsole = async (): Promise<void> => {
  if (!shouldPrepareWindowsConsole(process.platform, Boolean(process.stdout.isTTY))) return;
  // TUI 生命周期内只初始化一次(resume/会话重建等重复进入)。
  preparePromise ??= initializeWindowsConsoleUtf8();
  await preparePromise;
};

const initializeWindowsConsoleUtf8 = async (): Promise<void> => {
  let kernel32: Kernel32Bindings;
  try {
    kernel32 = await loadKernel32();
  } catch (error) {
    // koffi 不可用时仍尝试运行 TUI:在已 chcp 65001 的终端里渲染本来就正确。
    // 不静默吞掉:stderr 在 TUI 启动前写入(main.ts 的拦截此刻只是缓冲,退出时
    // 冲刷),极端环境下至少留痕;不阻断 TUI 启动。
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[zcode] Windows console UTF-8 init skipped: ${message}\n`);
    return;
  }

  const outputCp = kernel32.getConsoleOutputCp();
  if (outputCp !== utf8CodePage) {
    kernel32.setConsoleOutputCp(utf8CodePage);
  }
  const inputCp = kernel32.getConsoleCp();
  if (inputCp !== utf8CodePage) {
    kernel32.setConsoleCp(utf8CodePage);
  }

  const stdoutHandle = kernel32.getStdHandle(stdOutputHandleId);
  if (stdoutHandle) {
    const mode = [0];
    if (kernel32.getConsoleMode(stdoutHandle, mode)) {
      kernel32.setConsoleMode(stdoutHandle, mergeVirtualTerminalMode(mode[0]));
    }
  }

  process.once("exit", () => {
    if (outputCp !== utf8CodePage) kernel32.setConsoleOutputCp(outputCp);
    if (inputCp !== utf8CodePage) kernel32.setConsoleCp(inputCp);
  });
};
