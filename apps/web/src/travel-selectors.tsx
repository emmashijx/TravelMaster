import { Combobox } from "@base-ui/react/combobox";
import { useId, useRef } from "react";
import type { RefObject } from "react";
import { countries, matchesTravelOption, timeZones } from "./travel-options.ts";
import type { TravelOption } from "./travel-options.ts";

function OptionList({ anchor, empty }: { anchor: RefObject<HTMLDivElement | null>; empty: string }) {
  return (
    <Combobox.Portal>
      <Combobox.Positioner className="trip-picker-positioner" anchor={anchor} sideOffset={4} align="start">
        <Combobox.Popup className="trip-picker-popup">
          <Combobox.Empty className="trip-picker-empty">{empty}</Combobox.Empty>
          <Combobox.List className="trip-picker-list">
            {(option: TravelOption) => (
              <Combobox.Item className="trip-picker-option" key={option.id} value={option}>
                <span>{option.label}</span>
                <span className="trip-picker-detail">{option.detail}</span>
                <Combobox.ItemIndicator className="trip-picker-check" />
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );
}

function PickerTrigger({ label }: { label: string }) {
  return <Combobox.Trigger className="trip-picker-trigger" aria-label={label} />;
}

export function DestinationSelector({ value, onChange }: {
  value: TravelOption[];
  onChange: (value: TravelOption[]) => void;
}) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);

  return (
    <div className="trip-picker">
      <label htmlFor={id}>目的地</label>
      <Combobox.Root
        multiple
        autoHighlight
        items={countries}
        value={value}
        onValueChange={onChange}
        itemToStringLabel={option => option.label}
        filter={matchesTravelOption}
      >
        <div className="trip-picker-control" ref={anchor}>
          <Combobox.Chips className="trip-picker-chips">
            {value.map(option => (
              <Combobox.Chip className="trip-picker-chip" key={option.id} aria-label={option.label}>
                {option.label}
                <Combobox.ChipRemove className="trip-picker-remove" aria-label={`移除${option.label}`} />
              </Combobox.Chip>
            ))}
            <Combobox.Input
              id={id}
              placeholder={value.length ? "添加国家" : "选择或搜索国家"}
              aria-required="true"
            />
          </Combobox.Chips>
          <PickerTrigger label="展开国家列表" />
        </div>
        <OptionList anchor={anchor} empty="找不到匹配的国家" />
      </Combobox.Root>
    </div>
  );
}

export function TimeZoneSelector({ value, onChange }: {
  value: TravelOption | null;
  onChange: (value: TravelOption | null) => void;
}) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const options = value && !timeZones.some(zone => zone.id === value.id) ? [value, ...timeZones] : timeZones;

  return (
    <div className="trip-picker">
      <label htmlFor={id}>旅行时区</label>
      <Combobox.Root
        autoHighlight
        items={options}
        value={value}
        onValueChange={onChange}
        itemToStringLabel={option => option.id}
        filter={matchesTravelOption}
      >
        <div className="trip-picker-control" ref={anchor}>
          <Combobox.Input id={id} placeholder="选择或搜索时区" aria-describedby={`${id}-hint`} aria-required="true" />
          <PickerTrigger label="展开时区列表" />
        </div>
        <OptionList anchor={anchor} empty="找不到匹配的时区" />
      </Combobox.Root>
      <small id={`${id}-hint`} className="trip-picker-detail">时区根据首个目的地自动填写，也可手动调整。</small>
    </div>
  );
}
