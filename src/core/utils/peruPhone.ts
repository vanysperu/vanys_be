// Celular peruano: exactamente 9 dígitos (pedido del usuario, 29-nov: "limita
// a que sea máximo y mínimo 9 dígitos").
export const PERU_PHONE_REGEX = /^\d{9}$/;
export const PERU_PHONE_MESSAGE = "El celular debe tener 9 dígitos";

// Deja solo los dígitos del celular. Si viene con el código de país de Perú
// (+51 / 0051) y un número de 9 dígitos, se quita el código:
// "+51 987 654 321" -> "987654321" (como se copia desde WhatsApp).
// Si el valor no es texto, se devuelve tal cual para que el validator lo
// rechace con su mensaje.
export const normalizePeruvianPhone = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  const digits = value.replace(/\D/g, "");
  return digits.replace(/^(00)?51(?=\d{9}$)/, "");
};
