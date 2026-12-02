import { describe, it, expect } from "vitest";
import { previewCsvContacts } from "@shared/csv-contacts-preview";

describe("contacts CSV preview", () => {
  it("counts the contacts and shows the first ones with name and phone", () => {
    const csv = "﻿phone_number,first_name,last_name,email\r\n+923160698655,Abaid,Ali,a@x.com\r\n+971501234567,Sara,Khan,\r\n";

    expect(previewCsvContacts(csv)).toEqual({
      total: 2, missingPhone: 0, excelPhones: 0, noPhoneColumn: false,
      sample: [{ name: "Abaid Ali", phone: "+923160698655" }, { name: "Sara Khan", phone: "+971501234567" }],
    });
  });

  it("flags rows the upload won't add: no phone, or a number Excel turned into 9.23E+11", () => {
    const csv = 'name,phone\n"Ali, Abaid",9.23161E+11\nSara,\nJames,+14155550123\n';
    const p = previewCsvContacts(csv);

    expect(p).toMatchObject({ total: 3, missingPhone: 1, excelPhones: 1 });
    expect(p.sample).toEqual([{ name: "James", phone: "+14155550123" }]);
  });

  it("says when there is no phone column the upload can read", () => {
    expect(previewCsvContacts("Mobile,Name\n+1555,Sam\n")).toMatchObject({ noPhoneColumn: true, total: 1 });
    expect(previewCsvContacts("")).toMatchObject({ total: 0, noPhoneColumn: false });
  });
});
