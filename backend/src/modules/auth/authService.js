import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { createSession } from './sessionService.js';

const prisma = new PrismaClient();

export const registerUser = async (name, email, password) => {
  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true }
  });

  if (existingUser) {
    throw new Error('User already exists');
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  return prisma.$transaction(async tx => {
    const user = await tx.user.create({
      data: { name, email, password: hashedPassword },
      select: { id: true, name: true, email: true }
    });
    const credentials = await createSession(user.id, tx);
    return { user, credentials };
  });
};

export const authenticateUser = async (email, password) => {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true, email: true, password: true }
  });

  if (!user || !user.password) {
    throw new Error('Invalid email or password');
  }

  const isValidPassword = await bcrypt.compare(password, user.password);
  if (!isValidPassword) {
    throw new Error('Invalid email or password');
  }

  return { id: user.id, name: user.name, email: user.email };
};

export const getUserById = async (userId) => {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, phone: true, bio: true, profilePhoto: true, createdAt: true }
  });
};

export const updateUserProfile = async (userId, profileData) => {
  const { name, phone, bio, profilePhoto } = profileData;
  return prisma.user.update({
    where: { id: userId },
    data: {
      ...(name && { name }),
      ...(phone !== undefined && { phone }),
      ...(bio !== undefined && { bio }),
      ...(profilePhoto !== undefined && { profilePhoto })
    },
    select: { id: true, name: true, email: true, phone: true, bio: true, profilePhoto: true, createdAt: true }
  });
};
