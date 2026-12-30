"use client";

import { label as pt } from "./labels";
import { useMemo } from "react";
import CountryMultiSelect from "./countryMultiSelect";
import {
  ALL_COUNTRIES,
  REGION_PRESETS,
  isWorldwide,
  presetCountries,
  resolveAllowedCountries,
  type RegionKey,
} from "@/src/config/regions";

export interface RegionValue {
  regionPreset: RegionKey;
  includedCountries: string[];
  excludedCountries: string[];
}

export const emptyRegion: RegionValue = {
  regionPreset: "GLOBAL",
  includedCountries: [],
  excludedCountries: [],
};

interface RegionFieldsProps {
  value: RegionValue;
  onChange: (value: RegionValue) => void;
  inputClass: string;
  labelClass: string;
}

export default function RegionFields({
  value,
  onChange,
  inputClass,
  labelClass,
}: RegionFieldsProps) {
  const isCustom = value.regionPreset === "CUSTOM";
  const isGlobal = value.regionPreset === "GLOBAL";

  const presetSet = useMemo(
    () => new Set(presetCountries(value.regionPreset)),
    [value.regionPreset],
  );

  // Extras: países fora do preset que se podem somar.
  const extraOptions = useMemo(
    () => ALL_COUNTRIES.filter((c) => !presetSet.has(c)),
    [presetSet],
  );

  // Exclusões: só faz sentido excluir o que o preset (ou os extras) já cobre.
  const excludeOptions = useMemo(
    () => [...new Set([...presetSet, ...value.includedCountries])],
    [presetSet, value.includedCountries],
  );

  function changePreset(next: RegionKey) {
    const nextSet = new Set(presetCountries(next));
    const included = value.includedCountries.filter((c) => !nextSet.has(c));
    const base = new Set([...nextSet, ...included]);

    onChange({
      regionPreset: next,
      includedCountries: included,
      excludedCountries: value.excludedCountries.filter((c) => base.has(c)),
    });
  }

  function changeIncluded(included: string[]) {
    const base = new Set([...presetSet, ...included]);

    onChange({
      ...value,
      includedCountries: included,
      excludedCountries: value.excludedCountries.filter((c) => base.has(c)),
    });
  }

  const total = resolveAllowedCountries(value).length;

  return (
    <div className="space-y-4">
      <div>
        <label className={labelClass}>Região de ativação *</label>
        <select
          className={inputClass}
          value={value.regionPreset}
          onChange={(e) => changePreset(e.target.value as RegionKey)}
        >
          {Object.keys(REGION_PRESETS).map((key) => (
            <option key={key} value={key}>
              {pt(key)}
            </option>
          ))}
        </select>
      </div>

      {!isGlobal && (
        <CountryMultiSelect
          label={isCustom ? "Países permitidos" : "Países adicionais (opcional)"}
          hint={
            isCustom
              ? "Selecione todos os países onde a chave pode ser ativada."
              : "Adicione países fora da região selecionada."
          }
          value={value.includedCountries}
          options={extraOptions}
          onChange={changeIncluded}
          inputClass={inputClass}
          labelClass={labelClass}
        />
      )}

      <CountryMultiSelect
        label="Países excluídos"
        hint="Removidos da lista de países permitidos."
        value={value.excludedCountries}
        options={excludeOptions}
        onChange={(excluded) => onChange({ ...value, excludedCountries: excluded })}
        inputClass={inputClass}
        labelClass={labelClass}
      />

      <p className="text-xs text-neon-gray">
        {isWorldwide(value)
          ? "Cobertura mundial."
          : `${total} ${total === 1 ? "país selecionado" : "países selecionados"}.`}
        {" "}A cobertura da região é indicativa. Confirme as restrições da chave e ajuste as exclusões.
      </p>
    </div>
  );
}
