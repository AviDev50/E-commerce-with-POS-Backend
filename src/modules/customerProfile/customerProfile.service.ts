import prisma from "../../config/db.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOB_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_AGE_YEARS = 120;

function badRequest(message: string): never {
  const err: any = new Error(message);
  err.statusCode = 400;
  throw err;
}

function parseAndValidateDob(raw: unknown): Date | null {
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    badRequest("Date of birth must be in YYYY-MM-DD format");
  }

  const trimmed = raw.trim();
  if (trimmed === "") return null;

  const match = DOB_REGEX.exec(trimmed);
  if (!match) {
    badRequest("Date of birth must be in YYYY-MM-DD format");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    badRequest("Invalid date of birth");
  }

  const now = new Date();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  if (parsed > todayUtc) {
    badRequest("Date of birth cannot be in the future");
  }

  const minYear = now.getUTCFullYear() - MAX_AGE_YEARS;
  const minDateUtc = new Date(
    Date.UTC(minYear, now.getUTCMonth(), now.getUTCDate()),
  );
  if (parsed < minDateUtc) {
    badRequest(`Date of birth cannot be older than ${MAX_AGE_YEARS} years`);
  }

  return parsed;
}

// ==================== GET PROFILE ====================
export async function getProfile(customerId: string) {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      dob: true,
      gender: true,
      createdAt: true,
    },
  });

  if (!customer) {
    const err: any = new Error("Customer not found");
    err.statusCode = 404;
    throw err;
  }

  return customer;
}

// ==================== UPDATE PROFILE ====================
export async function updateProfile(customerId: string, body: any) {
  const { name, email, dob, gender } = body;

  const updateData: any = {};

  if (name !== undefined) {
    if (typeof name !== "string") {
      badRequest("Name must be a string");
    }
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      badRequest("Name must be between 2 and 100 characters");
    }
    updateData.name = cleanName;
  }

  if (email !== undefined) {
    if (email === null || email === "") {
      updateData.email = null;
    } else if (typeof email !== "string") {
      badRequest("Invalid email address");
    } else {
      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail === "") {
        updateData.email = null;
      } else if (cleanEmail.length > 254 || !EMAIL_REGEX.test(cleanEmail)) {
        badRequest("Invalid email address");
      } else {
        updateData.email = cleanEmail;
      }
    }
  }

  if (dob !== undefined) {
    updateData.dob = parseAndValidateDob(dob);
  }

  if (gender !== undefined) {
    if (!["MALE", "FEMALE", "OTHER"].includes(gender)) {
      badRequest("Invalid gender value");
    }
    updateData.gender = gender;
  }
  // phone aur password isse update NAHI honge — alag endpoints (OTP verify / change-password flow)

  const customer = await prisma.customer.update({
    where: { id: customerId },
    data: updateData,
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      dob: true,
      gender: true,
      updatedAt: true,
    },
  });

  return customer;
}

// ==================== DELETE PROFILE (HARD DELETE) ====================
export async function deleteProfile(customerId: string) {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
  });

  if (!customer) {
    const err: any = new Error("Customer not found");
    err.statusCode = 404;
    throw err;
  }

  await prisma.customer.delete({ where: { id: customerId } });
  // cascade rules schema me set hai, isliye related rows (address, review, wishlist, cart, refreshToken)
  // auto delete ho jayenge aur orders ka customerId/addressId auto null ho jayega — koi manual transaction nahi chahiye
}
