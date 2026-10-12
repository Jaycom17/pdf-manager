import { createUniver, LocaleType, mergeLocales } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import UniverPresetSheetsCoreEsES from "@univerjs/preset-sheets-core/locales/es-ES";
import { UniverSheetsFilterPreset } from "@univerjs/preset-sheets-filter";
import UniverPresetSheetsFilterEsES from "@univerjs/preset-sheets-filter/locales/es-ES";
import { UniverSheetsSortPreset } from "@univerjs/preset-sheets-sort";
import UniverPresetSheetsSortEsES from "@univerjs/preset-sheets-sort/locales/es-ES";
import { UniverSheetsFindReplacePreset } from "@univerjs/preset-sheets-find-replace";
import UniverPresetSheetsFindReplaceEsES from "@univerjs/preset-sheets-find-replace/locales/es-ES";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-filter/lib/index.css";
import "@univerjs/preset-sheets-sort/lib/index.css";
import "@univerjs/preset-sheets-find-replace/lib/index.css";

/**
 * Crea una instancia de Univer (OSS) en modo oscuro y español dentro del contenedor dado.
 * No se usa Univer Pro: sin import/export nativo, sin marca de agua.
 *
 * Incluye filtros por columna (Ctrl+Shift+L, como en Excel) y ordenamiento A→Z / Z→A,
 * que en Univer vienen como presets separados del núcleo.
 *
 * También incluye Buscar y reemplazar (Ctrl+F / Ctrl+H, como en Excel), que en Univer
 * viene como un preset separado del núcleo.
 */
export function createSheetApp(container: HTMLElement) {
  return createUniver({
    darkMode: true,
    locale: LocaleType.ES_ES,
    locales: {
      [LocaleType.ES_ES]: mergeLocales(
        UniverPresetSheetsCoreEsES,
        UniverPresetSheetsFilterEsES,
        UniverPresetSheetsSortEsES,
        UniverPresetSheetsFindReplaceEsES,
      ),
    },
    presets: [
      UniverSheetsCorePreset({
        container,
        header: true,
        toolbar: true,
        formulaBar: true,
      }),
      UniverSheetsFilterPreset(),
      UniverSheetsSortPreset(),
      UniverSheetsFindReplacePreset(),
    ],
  });
}
