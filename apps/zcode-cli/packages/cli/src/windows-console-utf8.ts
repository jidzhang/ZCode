// Windows 原生终端 TUI 乱码修复(2026-12-06):
// opentui 的 Zig 原生渲染器直接向控制台句柄写 UTF-8 字节,不走 Node 的
// process.stdout(libuv WriteConsoleW 路径,不受控制台代码页影响)。中文
// Windows 控制台默认输出代码页为 GBK(936),UTF-8 字节按 GBK 配对误解码:
// 中文显示为"锛?"类乱码;且 UTF-8 尾字节(如 U+FF1A 的 0x9A)恰好是合法
// GBK 前导字节,会把紧随其后的 ESC(0x1B)配对吞掉,解码器输出 '?' 后剩余
// 序列按字面打印。回归证据:ConPTY 探针(.scratch/tui-pty-probe.mjs)修复前
// 抓到 470 处 `?[0m` 字面残片,修复后为 0;用户实机截图同症状。
// 修复:TUI 启动前只把输出代码页切到 65001(UTF-8),进程退出时恢复。仅
// win32 且 stdout 为 TTY 时执行,headless/管道与 macOS/Linux 零开销;koffi
// 是 CLI 发布依赖。VT 处理与输入代码页由 opentui 自管,不要在这里插手
// (实测 SetConsoleMode 会让 opentui 启动即挂死,见下方隔离记录)。

const utf8CodePage = 65001;

export const shouldPrepareWindowsConsole = (platform: string, stdoutIsTty: boolean): boolean =>
  platform === "win32" && stdoutIsTty;

type Kernel32Bindings = {
  getConsoleOutputCp: () => number;
  setConsoleOutputCp: (codePage: number) => number;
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
  // 绑定在加载时各做一次;调用点只有启动 get/set 与退出恢复,反复重绑没有意义。
  const bind =
    (name: string, returnType: string, parameterTypes: string[]) =>
    (...args: unknown[]): unknown =>
      (library.func(name, returnType, parameterTypes) as (...args: unknown[]) => unknown)(...args);
  const getConsoleOutputCp = bind("GetConsoleOutputCP", "uint32", []);
  const setConsoleOutputCp = bind("SetConsoleOutputCP", "int", ["uint32"]);
  return {
    getConsoleOutputCp: (): number => getConsoleOutputCp() as number,
    setConsoleOutputCp: (codePage: number): number => setConsoleOutputCp(codePage) as number,
  };
};

let preparePromise: Promise<void> | undefined;

export const prepareWindowsTuiConsole = async (): Promise<void> => {
  if (!shouldPrepareWindowsConsole(process.platform, Boolean(process.stdout.isTTY))) return;
  // TUI 生命周期内只初始化一次(resume/会话重建等重复进入)。
  // initializeWindowsConsoleUtf8 自身永不 reject:任何一步失败(koffi 不可用、
  // FFI 调用抛错)都吞错留痕后正常返回。这是结构性保证—— rejection 一旦被
  // preparePromise 缓存,本次和同进程后续所有 TUI 入口(resume/重建)都会
  // await 失败,违反"不阻断 TUI 启动"约定,所以边界收在初始化函数内部,
  // 不靠逐调用点补 catch 维持。
  preparePromise ??= initializeWindowsConsoleUtf8();
  await preparePromise;
};

const initializeWindowsConsoleUtf8 = async (): Promise<void> => {
  // 只切输出代码页,不动输入代码页与控制台模式:ConPTY 隔离矩阵实测(2026-12-06,
  // .scratch/tui-pty-mode-*.txt),单独开 VT(SetConsoleMode)会让 opentui 启动
  // 即挂死(渲染 true→false),仅切输出 CP 则渲染正常且 ESC 残片归零。VT 与
  // 输入由 opentui 自管,这里不插手。
  try {
    const kernel32 = await loadKernel32();
    const outputCp = kernel32.getConsoleOutputCp();
    if (outputCp !== utf8CodePage) {
      kernel32.setConsoleOutputCp(utf8CodePage);
    }

    process.once("exit", () => {
      if (outputCp !== utf8CodePage) kernel32.setConsoleOutputCp(outputCp);
    });
  } catch (error) {
    // koffi 不可用/FFI 调用失败时仍尝试运行 TUI:在已 chcp 65001 的终端里渲染
    // 本来就正确。不静默吞掉:stderr 在 TUI 启动前写入(main.ts 的拦截此刻只是
    // 缓冲,退出时冲刷),极端环境下至少留痕;不阻断 TUI 启动。
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[zcode] Windows console UTF-8 init unavailable: ${message}\n`);
  }
};
