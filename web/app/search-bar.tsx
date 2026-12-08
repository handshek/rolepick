// The home page search bar's pickers: Role (a searchable checkbox list with your own roles and an Add row) and the
// checkbox menus for Level, Workplace and Region. Built from the Doop frames "Role picker · open" and
// "Role picker · typing, adding, empty". Rows use Quartz's one list recipe (menu-popup, menu-item, menu-label).

import { useMemo, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Menu } from "@base-ui/react/menu";
import { ROLE_GROUPS, findRole } from "../../src/role-list.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/quartz/ui/dropdown-menu";
import { Icon, Add, Checkmark, ChevronDown, Close, Search } from "@/components/quartz/icon";
import { overlayMotion, overlaySurface } from "@/lib/quartz/overlay";
import { useQuartzPortal } from "@/lib/quartz/portal";
import { cn } from "@/lib/quartz/utils";

/** The Add row's value. Never a real role: roles are trimmed text. */
const ADD = "\u0001add";

type Group = { value: string; items: string[] };

const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, " ").trim();
const same = (a: string, b: string) => norm(a) === norm(b);
const listed = new Set(ROLE_GROUPS.flatMap((g) => g.roles.map(norm)));

/** "Yours" heads the list: the roles you added, and any ticked role the list doesn't have (from a resume or a recent search). */
function yours(own: string[], picked: string[]): string[] {
  const out: string[] = [];
  for (const r of [...own, ...picked]) if (!listed.has(norm(r)) && !out.some((o) => same(o, r))) out.push(r);
  return out;
}

export function RolePicker({ value, onChange, own, onOwnChange, fromResume }: { value: string[]; onChange: (roles: string[]) => void; own: string[]; onOwnChange: (roles: string[]) => void; fromResume?: boolean }) {
  const [query, setQuery] = useState("");
  const container = useQuartzPortal();
  const q = query.trim();
  const mine = useMemo(() => yours(own, value), [own, value]);

  const groups = useMemo<Group[]>(() => [...(mine.length ? [{ value: "Yours", items: mine }] : []), ...ROLE_GROUPS.map((g) => ({ value: g.group, items: g.roles })), { value: ADD, items: [ADD] }], [mine]);
  const shown = useMemo<Group[]>(() => {
    const lists = groups.filter((g) => g.value !== ADD);
    if (!q) return lists;
    const hits = lists.map((g) => ({ ...g, items: g.items.filter((r) => norm(r).includes(norm(q))) })).filter((g) => g.items.length);
    const exists = findRole(q) || mine.some((r) => same(r, q));
    return exists ? hits : [...hits, { value: ADD, items: [ADD] }];
  }, [groups, q, mine]);

  const remove = (role: string) => {
    onOwnChange(own.filter((r) => !same(r, role)));
    onChange(value.filter((r) => !same(r, role)));
  };

  return (
    <Combobox.Root
      multiple
      autoHighlight
      items={groups}
      filteredItems={shown}
      value={value}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={(open) => !open && setQuery("")}
      onValueChange={(next: string[]) => {
        if (!next.includes(ADD)) return onChange(next);
        const role = q.replace(/\s+/g, " ");
        if (!mine.some((r) => same(r, role))) onOwnChange([...own, role]);
        onChange([...next.filter((r) => r !== ADD && !same(r, role)), role]);
        setQuery("");
      }}
    >
      {/* A segment of the bar, like Level: an open Button would turn ink, and the view's one ink fill is Find jobs. */}
      <Combobox.Trigger aria-label={value.length ? `Roles: ${value.join(", ")}` : "Roles"} data-from-resume={fromResume || undefined} className="bar-segment min-w-0 lg:flex-1">
        <span className={cn("truncate", !value.length && "text-text-3")}>{value.length ? value.join(", ") : "Role"}</span>
        <Icon icon={ChevronDown} size={12} className="text-text-3" />
      </Combobox.Trigger>
      <Combobox.Portal container={container}>
        <Combobox.Positioner className="role-positioner" align="start" sideOffset={6} collisionPadding={8}>
          {/* A tap opens the list without the keyboard, which would cover half of it; tapping the search row brings it up. */}
          <Combobox.Popup initialFocus={(type) => type !== "touch"} className={cn("role-popup", overlaySurface, overlayMotion)}>
            <div className="search-row rule-row">
              <Icon icon={Search} size={16} />
              <Combobox.Input data-control aria-label="Search roles" placeholder="Search roles" className="search-field" spellCheck={false} />
            </div>
            <Combobox.List className="menu-popup role-list">
              {(g: Group) =>
                g.value === ADD ? (
                  <Combobox.Group key={ADD} items={g.items}>
                    {shown.length > 1 && <Combobox.Separator className="menu-separator" />}
                    <Combobox.Collection>
                      {() => (
                        <Combobox.Item key={ADD} value={ADD} className="menu-item">
                          <Icon icon={Add} size={16} />
                          <span className="truncate">Add “{q}”</span>
                        </Combobox.Item>
                      )}
                    </Combobox.Collection>
                  </Combobox.Group>
                ) : (
                  <Combobox.Group key={g.value} items={g.items}>
                    <Combobox.GroupLabel className="menu-label">{g.value}</Combobox.GroupLabel>
                    <Combobox.Collection>
                      {(role: string) => (
                        <Combobox.Item key={role} value={role} className="menu-item">
                          <PickBox />
                          <span className="min-w-0 flex-1 truncate">
                            <Match text={role} q={q} />
                          </span>
                          {g.value === "Yours" && (
                            // Mouse only: a button inside an option isn't reachable by keys, and unticking is the keyboard path.
                            <span
                              role="button"
                              tabIndex={-1}
                              aria-label={`Remove ${role}`}
                              className="role-remove"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                remove(role);
                              }}
                            >
                              <Icon icon={Close} size={12} />
                            </span>
                          )}
                        </Combobox.Item>
                      )}
                    </Combobox.Collection>
                    {g.value === "Yours" && !q && <Combobox.Separator className="menu-separator" />}
                  </Combobox.Group>
                )
              }
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** The typed text in the role's name, in the label's strong weight. */
function Match({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <strong className="role-match">{text.slice(i, i + q.length)}</strong>
      {text.slice(i + q.length)}
    </>
  );
}

/** The tick box drawn inside a row: the row is the control, so the box is only its picture. */
function PickBox() {
  return (
    <span aria-hidden className="pick-box">
      <Icon icon={Checkmark} size={12} />
    </span>
  );
}

/** Level, Workplace or Region: a bar segment that opens a menu of tick rows. Several can be ticked; none means any. */
export function PickMenu<T extends string>({ name, options, value, onChange, summary, fromResume, className }: { name: string; options: { id: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; summary: string; fromResume?: boolean; className?: string }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label={`${name}: ${summary}`} data-from-resume={fromResume || undefined} className={cn("bar-segment min-w-0", className)}>
        <span className="truncate">{summary}</span>
        <Icon icon={ChevronDown} size={12} className="text-text-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        {options.map((o) => (
          <Menu.CheckboxItem
            key={o.id}
            className="menu-item"
            checked={value.includes(o.id)}
            onCheckedChange={(on) => onChange(on ? options.map((x) => x.id).filter((id) => id === o.id || value.includes(id)) : value.filter((v) => v !== o.id))}
          >
            <PickBox />
            {o.label}
          </Menu.CheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Any region", the one ticked name, or "2 regions". */
export function pickSummary<T extends string>(value: T[], options: { id: T; label: string }[], any: string, plural: string): string {
  if (!value.length) return any;
  if (value.length === 1) return options.find((o) => o.id === value[0])?.label ?? any;
  return `${value.length} ${plural}`;
}
