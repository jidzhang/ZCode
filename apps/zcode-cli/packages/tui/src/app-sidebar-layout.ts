import { RGBA } from "@mbears/opentui-core";
import { useTerminalDimensions } from "@mbears/opentui-react";
import { useCallback, useMemo, useState } from "react";
import { DEFAULT_UI_SIDEBAR_PREFERENCE, type UiSidebarPreference } from "@zcode/contracts";

export const SIDEBAR_WIDTH = 42;
export const SIDEBAR_HORIZONTAL_PADDING_COLUMNS = 1;
export const SIDEBAR_CONTENT_WIDTH = SIDEBAR_WIDTH - SIDEBAR_HORIZONTAL_PADDING_COLUMNS * 2;
const SIDEBAR_AUTO_VISIBLE_BREAKPOINT = 120;
export const SIDEBAR_OVERLAY_BACKGROUND = RGBA.fromInts(0, 0, 0, 70);

type SidebarPreference = UiSidebarPreference;
export type SidebarSectionId = "apis" | "mcp" | "modifiedFiles" | "todos" | "subagents";
export type SidebarSectionExpansion = Record<SidebarSectionId, boolean>;

type SidebarControllerState = {
  narrowOverlayOpen: boolean;
  preference: SidebarPreference;
  sections: SidebarSectionExpansion;
};

export type SidebarLayout = {
  overlay: boolean;
  reservedWidth: number;
  visible: boolean;
  wide: boolean;
};

type SidebarController = {
  layout: SidebarLayout;
  sections: SidebarSectionExpansion;
  terminalWidth: number;
  toggleSidebarSection: (section: SidebarSectionId) => boolean;
  toggleSidebar: () => boolean;
};

export const DEFAULT_SIDEBAR_STATE: SidebarControllerState = {
  narrowOverlayOpen: false,
  preference: DEFAULT_UI_SIDEBAR_PREFERENCE,
  sections: {
    subagents: true,
    apis: true,
    mcp: true,
    modifiedFiles: true,
    todos: true,
  },
};

export function useSidebarController(options?: {
  /** 用户持久化偏好(config.ui.sidebar);缺省 auto(按终端宽度自适应)。 */
  initialPreference?: SidebarPreference;
  /** 偏好变化时上报;持久化所有权留在 CLI(用户级配置文件)。 */
  onPreferenceChange?: (preference: SidebarPreference) => void;
}): SidebarController {
  const { width } = useTerminalDimensions();
  // 解构出函数引用作为依赖:oxlint 对 `options?.onPreferenceChange` 可选链
  // 依赖同时报 missing(options)与 unnecessary(options.o...)互相矛盾,解构
  // 后依赖语义明确——只在回调引用变化时重建。
  const onPreferenceChange = options?.onPreferenceChange;
  const [state, setState] = useState<SidebarControllerState>({
    ...DEFAULT_SIDEBAR_STATE,
    preference: options?.initialPreference ?? DEFAULT_SIDEBAR_STATE.preference,
  });
  const terminalWidth = Math.floor(width);
  const layout = useMemo(
    () => sidebarLayoutForTerminal(terminalWidth, state),
    [state, terminalWidth],
  );
  const toggleSidebar = useCallback(() => {
    const nextState = toggleSidebarState(state, terminalWidth);
    const nextLayout = sidebarLayoutForTerminal(terminalWidth, nextState);

    setState(nextState);
    // 偏好持久化:仅在用户显式切换产生新偏好时上报,不覆盖存储里的同值。
    if (nextState.preference !== state.preference) {
      onPreferenceChange?.(nextState.preference);
    }
    return nextLayout.visible;
  }, [state, terminalWidth, onPreferenceChange]);
  const toggleSidebarSection = useCallback(
    (section: SidebarSectionId) => {
      const sections = toggleSidebarSectionState(state.sections, section);
      setState({ ...state, sections });
      return sections[section];
    },
    [state],
  );

  return {
    layout,
    sections: state.sections,
    terminalWidth,
    toggleSidebarSection,
    toggleSidebar,
  };
}

export function sidebarLayoutForTerminal(
  terminalWidth: number,
  state: SidebarControllerState,
): SidebarLayout {
  const wide = isWideSidebarTerminal(terminalWidth);
  const visible = state.narrowOverlayOpen || (state.preference === "auto" && wide);
  const overlay = visible && !wide;

  return {
    overlay,
    reservedWidth: visible && !overlay ? SIDEBAR_WIDTH : 0,
    visible,
    wide,
  };
}

export function toggleSidebarState(
  state: SidebarControllerState,
  terminalWidth: number,
): SidebarControllerState {
  const layout = sidebarLayoutForTerminal(terminalWidth, state);
  // 不变式(spec Persistence:never persisted)集中在这一个表达式:窄终端 overlay
  // 的开与合都是临时态,永不改写偏好(否则 hidden 用户借窄屏看一眼,docked 侧栏
  // 下次宽终端启动就会复活);只有宽终端 docked 侧栏才把用户显式切换落进偏好
  // (显示=回到默认自适应,隐藏=hidden)。此前按分支重复编码,隐藏分支先落了
  // 守卫、显示分支漏掉,回归测试锁定两条路径。
  const preference = layout.wide
    ? layout.visible
      ? "hidden" // 宽终端 docked 侧栏当前可见:本次切换是显式隐藏。
      : DEFAULT_UI_SIDEBAR_PREFERENCE // 当前隐藏:重新显示,回到默认自适应。
    : state.preference;
  // narrowOverlayOpen 只在窄终端且侧栏未显示时置 true(开 overlay),其余状态一律收起。
  return {
    narrowOverlayOpen: !layout.visible && !layout.wide,
    preference,
    sections: state.sections,
  };
}

function isWideSidebarTerminal(terminalWidth: number): boolean {
  return Math.floor(terminalWidth) > SIDEBAR_AUTO_VISIBLE_BREAKPOINT;
}

export function toggleSidebarSectionState(
  sections: SidebarSectionExpansion,
  section: SidebarSectionId,
): SidebarSectionExpansion {
  return {
    ...sections,
    [section]: !sections[section],
  };
}
