import { useFormatter, type DateTimeFormatOptions } from "next-intl";

/**
 * Datums in client components. Server en browser kennen soms andere taalregels ("22 dec 12:00" of "22 dec, 12:00");
 * zonder de komma is de tekst aan beide kanten gelijk en geeft React geen hydratiefout.
 */
export function useDateFormat() {
  const format = useFormatter();
  return { dateTime: (date: Date, options: DateTimeFormatOptions) => format.dateTime(date, options).replace(",", "") };
}
