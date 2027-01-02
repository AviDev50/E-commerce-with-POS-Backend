/*
  Warnings:

  - A unique constraint covering the columns `[transactionRef]` on the table `refunds` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX `refunds_transactionRef_key` ON `refunds`(`transactionRef`);
