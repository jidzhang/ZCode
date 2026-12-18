// @vitest-environment jsdom
import { createElement, memo } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectTree } from "@/project-sidebar/contract.js";
import {
  ProjectDirectoryProvider,
  useProjectDirectory,
} from "@/project-sidebar/ProjectDirectoryProvider.js";
const { read, deviceNames } = vi.hoisted(() => ({ read: vi.fn(), deviceNames: new Map() }));
vi.mock("@/project-sidebar/useProjectTree.js", () => ({ useProjectTree: read }));
vi.mock("@/hooks/useWorkspaceServices.js", () => ({
  useBaseWorkspaceServices: () => ({ broadcastService: { onMessage: () => ({ dispose() {} }) } }),
  useOptionalBaseWorkspaceServices: () => undefined,
}));
vi.mock("@/hooks/useSourceServerDisplayNames.js", () => ({
  useSourceServerDisplayNames: () => deviceNames,
}));
// 上游 4.2.0 的目录 provider 还会读取 tab store 判断任务 reveal 目标；本用例只验证目录共享，
// 不需要完整的 TabStoreProvider，给一个空的只读 store API 即可。
vi.mock("@/store/TabStoreProvider.js", () => {
  const api = { getState: () => ({ activeTabId: null, tabs: [] }) };
  return { useTabStoreApi: () => api };
});
afterEach(cleanup);
it("SBV04：两个消费者共用目录，视图切换不改变手动项目顺序", () => {
  localStorage.clear();
  const base = {
    hostId: "local",
    name: "name",
    roots: [],
    pinned: false,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    nameOverridden: false,
  };
  const tree: ProjectTree = {
    projects: [
      { ...base, id: "one", position: 1 },
      { ...base, id: "two", position: 2 },
      { ...base, id: "pin", position: 3, pinned: true },
    ],
    tasks: [{ taskId: "t", projectId: "two", hostId: "local", updatedAt: 10 } as never],
  };
  read.mockReturnValue({ tree, factTree: tree });
  function Consumer({ name }: { name: string }) {
    const { projects, preferences } = useProjectDirectory();
    return createElement(
      "button",
      { onClick: () => preferences.setView("timeline"), "data-testid": name },
      projects.map((p) => p.id).join(","),
    );
  }
  render(
    createElement(
      ProjectDirectoryProvider,
      null,
      createElement(Consumer, { name: "sidebar" }),
      createElement(ProjectDirectoryProvider, null, createElement(Consumer, { name: "composer" })),
    ),
  );
  expect(read).toHaveBeenCalledOnce();
  // 默认（未拖拽）按项目内最近任务活动排序：two 有 updatedAt=10 的任务，one 无任务
  // 以自身 updatedAt=1 兜底，故 two 在 one 之前；pin 置顶仍最前。本用例断言的是
  // 两个消费者共用同一目录、切换视图后顺序保持一致。
  expect(screen.getByTestId("composer").textContent).toBe("pin,two,one");
  fireEvent.click(screen.getByTestId("sidebar"));
  expect(screen.getByTestId("composer").textContent).toBe("pin,two,one");
  expect(screen.getByTestId("sidebar").textContent).toBe("pin,two,one");
});

it("父级草稿更新不广播等价目录，项目改名仍更新消费者", () => {
  localStorage.clear();
  const tree: ProjectTree = {
    projects: [
      {
        id: "one",
        hostId: "local",
        name: "Before",
        roots: [],
        pinned: false,
        deleted: false,
        position: 1,
        createdAt: 1,
        updatedAt: 1,
        nameOverridden: true,
      },
    ],
    tasks: [],
  };
  read.mockReturnValue({ tree, factTree: tree });
  const observed = vi.fn();
  const Consumer = memo(function Consumer() {
    const { projects } = useProjectDirectory();
    observed(projects);
    return createElement("span", null, projects.map((project) => project.name).join(","));
  });
  const view = render(createElement(ProjectDirectoryProvider, null, createElement(Consumer)));
  observed.mockClear();
  view.rerender(createElement(ProjectDirectoryProvider, null, createElement(Consumer)));
  expect(observed).not.toHaveBeenCalled();
  const renamed = { ...tree, projects: [{ ...tree.projects[0]!, name: "After" }] };
  read.mockReturnValue({ tree: renamed, factTree: renamed });
  view.rerender(createElement(ProjectDirectoryProvider, null, createElement(Consumer)));
  expect(screen.getByText("After")).toBeTruthy();
  expect(observed).toHaveBeenCalled();
});
