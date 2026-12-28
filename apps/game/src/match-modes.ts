const icons: Record<string, string> = {
  casual: "/ui/modes/casual.svg",
  competitive: "/ui/modes/competitive.svg",
  deathmatch: "/ui/modes/deathmatch.svg",
};
export const matchModeIcon = (mode: string): string | undefined => icons[mode];
