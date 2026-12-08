// The home page search bar's pickers: Role (a searchable checkbox list with your own roles and an Add row), Country
// (the same searchable list, grouped by area) and the checkbox menus for Level and Workplace. Built from the Doop frames
// "Role picker · open" and "Role picker · typing, adding, empty". Rows use Quartz's one list recipe (menu-popup,
// menu-item, menu-label).

import { useMemo, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Menu } from "@base-ui/react/menu";
import { ADD, SELECTED, YOURS, roleGroups, same, shownGroups, yours, type Group } from "./role-groups.ts";
import { WORLDWIDE, countryGroups, regionLabel, shownCountryGroups, type CountryGroup } from "./country-groups.ts";
import { regionsLabel, type Region } from "../../src/search.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/quartz/ui/dropdown-menu";
import { Icon, Add, Checkmark, ChevronDown, Close, Search } from "@/components/quartz/icon";
import { overlayMotion, overlaySurface } from "@/lib/quartz/overlay";
import { useQuartzPortal } from "@/lib/quartz/portal";
import { cn } from "@/lib/quartz/utils";

export function RolePicker({ value, onChange, own, onOwnChange, fromResume }: { value: string[]; onChange: (roles: string[]) => void; own: string[]; onOwnChange: (roles: string[]) => void; fromResume?: boolean }) {
  const [query, setQuery] = useState("");
  const container = useQuartzPortal();
  const q = query.trim();
  // The ticked roles when the menu opened, held until it has faded out. While closed the list follows the ticks, so
  // opening doesn't reorder it under the combobox's first highlight (it lands on a ticked role).
  const [held, setHeld] = useState<string[] | null>(null);
  const mine = useMemo(() => yours(own, value), [own, value]);
  const groups = useMemo(() => roleGroups(own, value, held ?? value), [own, value, held]);
  const shown = useMemo(() => shownGroups(groups, q, own, value), [groups, q, own, value]);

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
      onOpenChange={(open) => (open ? setHeld(value) : setQuery(""))}
      onOpenChangeComplete={(open) => !open && setHeld(null)}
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
                          {g.value === YOURS && (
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
                    {(g.value === SELECTED || g.value === YOURS) && !q && <Combobox.Separator className="menu-separator" />}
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

/**
 * Country: the Role picker's searchable list for places, grouped by area, with Anywhere on top and the places ticked
 * when it opened under "Selected". The segment shows the one ticked name or a count; nothing ticked is "Any country".
 */
export function CountryPicker({ value, onChange }: { value: Region[]; onChange: (v: Region[]) => void }) {
  const [query, setQuery] = useState("");
  const container = useQuartzPortal();
  const q = query.trim();
  // Held like Role's: the ticked places when the list opened, until it has faded out.
  const [held, setHeld] = useState<Region[] | null>(null);
  const groups = useMemo(() => countryGroups(held ?? value), [held, value]);
  const shown = useMemo(() => shownCountryGroups(groups, q), [groups, q]);
  const summary = regionsLabel(value);

  return (
    <Combobox.Root
      multiple
      autoHighlight
      items={groups}
      filteredItems={shown}
      value={value}
      itemToStringLabel={regionLabel}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={(open) => (open ? setHeld(value) : setQuery(""))}
      onOpenChangeComplete={(open) => !open && setHeld(null)}
      onValueChange={(next: Region[]) => onChange(next)}
    >
      <Combobox.Trigger aria-label={`Country: ${summary}`} className="bar-segment min-w-0 lg:w-40 lg:flex-none">
        <span className="truncate">{summary}</span>
        <Icon icon={ChevronDown} size={12} className="text-text-3" />
      </Combobox.Trigger>
      <Combobox.Portal container={container}>
        <Combobox.Positioner className="role-positioner" align="start" sideOffset={6} collisionPadding={8}>
          <Combobox.Popup initialFocus={(type) => type !== "touch"} className={cn("role-popup", overlaySurface, overlayMotion)}>
            <div className="search-row rule-row">
              <Icon icon={Search} size={16} />
              <Combobox.Input data-control aria-label="Search countries" placeholder="Search countries" className="search-field" spellCheck={false} />
            </div>
            <Combobox.List className="menu-popup role-list">
              {(g: CountryGroup) => (
                <Combobox.Group key={g.value} items={g.items}>
                  {g.value === WORLDWIDE ? null : <Combobox.GroupLabel className="menu-label">{g.value}</Combobox.GroupLabel>}
                  <Combobox.Collection>
                    {(id: Region) => (
                      <Combobox.Item key={id} value={id} className="menu-item">
                        <PickBox />
                        <span className="min-w-0 flex-1 truncate">
                          <Match text={regionLabel(id)} q={q} />
                        </span>
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                  {(g.value === SELECTED || g.value === WORLDWIDE) && !q && <Combobox.Separator className="menu-separator" />}
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** The typed text in the name, in the label's strong weight: at the start of a word if it is there. */
function Match({ text, q }: { text: string; q: string }) {
  const lower = text.toLowerCase();
  const t = q.toLowerCase();
  const i = !q ? -1 : lower.startsWith(t) ? 0 : lower.indexOf(` ${t}`) + 1 || lower.indexOf(t);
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

/** Level or Workplace: a bar segment that opens a menu of tick rows. Several can be ticked; none means any. */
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

/** "Any workplace", the one ticked name, or "2 workplaces". */
export function pickSummary<T extends string>(value: T[], options: { id: T; label: string }[], any: string, plural: string): string {
  if (!value.length) return any;
  if (value.length === 1) return options.find((o) => o.id === value[0])?.label ?? any;
  return `${value.length} ${plural}`;
}
