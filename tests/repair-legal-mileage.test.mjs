import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LEGAL_MILEAGE_ERROR_MESSAGE,
  needsLegalMileageForStatusChange,
} from "../src/frontend/repair-mileage-validation.js";

test("requires mileage > 1 for legal work orders leaving 'В работе' except 'Отменен'", () => {
  const legalCard = { counterpartyName: "ООО АвтоТранс", status: "В работе" };
  const legalData = { isLegalEntity: true, mileage: 0 };

  // Legal work order, В работе -> Готов к проверке / Готов к отправке / Завершен успешно, mileage 0 or 1 -> blocked
  for (const nextStatus of ["Готов к проверке", "Готов к отправке", "Обратить внимание", "Завершен успешно"]) {
    for (const mileage of [0, 1, null, undefined, ""]) {
      assert.equal(
        needsLegalMileageForStatusChange({
          documentType: "workOrder",
          card: legalCard,
          data: legalData,
          currentStatus: "В работе",
          nextStatus,
          mileage,
        }),
        true,
        `expected block for nextStatus=${nextStatus}, mileage=${mileage}`,
      );
    }
    // mileage >= 2 -> allowed
    assert.equal(
      needsLegalMileageForStatusChange({
        documentType: "workOrder",
        card: legalCard,
        data: legalData,
        currentStatus: "В работе",
        nextStatus,
        mileage: 2,
      }),
      false,
    );
    assert.equal(
      needsLegalMileageForStatusChange({
        documentType: "workOrder",
        card: legalCard,
        data: legalData,
        currentStatus: "В работе",
        nextStatus,
        mileage: 125000,
      }),
      false,
    );
  }

  // Legal work order, В работе -> Отменен / Отменён -> allowed even with mileage 0
  assert.equal(
    needsLegalMileageForStatusChange({
      documentType: "workOrder",
      card: legalCard,
      data: legalData,
      currentStatus: "В работе",
      nextStatus: "Отменен",
      mileage: 0,
    }),
    false,
  );
  assert.equal(
    needsLegalMileageForStatusChange({
      documentType: "workOrder",
      card: legalCard,
      data: legalData,
      currentStatus: "В работе",
      nextStatus: "Завершен",
      completionVariant: "cancelled",
      mileage: 1,
    }),
    false,
  );

  // Legal work order, NOT leaving "В работе" -> allowed
  assert.equal(
    needsLegalMileageForStatusChange({
      documentType: "workOrder",
      card: legalCard,
      data: legalData,
      currentStatus: "Готов к проверке",
      nextStatus: "Готов к отправке",
      mileage: 0,
    }),
    false,
  );

  // Individual (физ. лицо) -> allowed even with mileage 0
  assert.equal(
    needsLegalMileageForStatusChange({
      documentType: "workOrder",
      card: { status: "В работе" },
      data: { isLegalEntity: false, mileage: 0 },
      currentStatus: "В работе",
      nextStatus: "Готов к проверке",
      mileage: 0,
    }),
    false,
  );

  // Customer order (Заказ покупателя, not workOrder) -> allowed even for legal entity
  assert.equal(
    needsLegalMileageForStatusChange({
      documentType: "order",
      card: legalCard,
      data: legalData,
      currentStatus: "В работе",
      nextStatus: "Завершен успешно",
      mileage: 0,
    }),
    false,
  );

  assert.match(LEGAL_MILEAGE_ERROR_MESSAGE, /пробег/i);
});
