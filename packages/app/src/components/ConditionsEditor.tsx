import { OptionPicker } from "./OptionPicker";
import type { SnowCondition, WeatherTag } from "@skinalyzer/core";

interface Props {
  weather: WeatherTag[];
  snow: SnowCondition[];
  weatherOptions: string[];
  snowOptions: string[];
  stacked?: boolean;
  onWeatherChange: (next: WeatherTag[], optionEdited?: boolean) => void;
  onSnowChange: (next: SnowCondition[], optionEdited?: boolean) => void;
  onWeatherOptionsChange: (options: string[]) => void;
  onSnowOptionsChange: (options: string[]) => void;
}

export function ConditionsEditor({
  weather,
  snow,
  weatherOptions,
  snowOptions,
  stacked = false,
  onWeatherChange,
  onSnowChange,
  onWeatherOptionsChange,
  onSnowOptionsChange,
}: Props) {
  return (
    <div className="conditions-editor">
      <div className={stacked ? "form-grid-2" : "detail-field-pair"}>
        <div className={stacked ? "form-field" : "detail-field detail-field-top"}>
          <label className={stacked ? undefined : "detail-field-label"}>Weather</label>
          <OptionPicker field="weather"
            value={weather}
            options={weatherOptions}
            onChange={onWeatherChange}
            onOptionsChange={onWeatherOptionsChange}
          />
        </div>

        <div className={stacked ? "form-field" : "detail-field detail-field-top"}>
          <label className={stacked ? undefined : "detail-field-label"}>Snow</label>
          <OptionPicker field="snow"
            value={snow}
            options={snowOptions}
            onChange={onSnowChange}
            onOptionsChange={onSnowOptionsChange}
          />
        </div>
      </div>
    </div>
  );
}
