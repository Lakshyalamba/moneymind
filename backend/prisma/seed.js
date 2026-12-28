import { transactionData } from '../src/modules/transactions/transactionContract.js';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

import { getDemoSeedConfig } from './seed-config.js';

async function seedDemo(prisma, password) {
    const demoEmail = 'demo@moneymind.invalid';
    const existingUser = await prisma.user.findUnique({
        where: { email: demoEmail },
        select: { id: true }
    });

    if (existingUser) {
        console.log('Demo account already exists. No data changed.');
        return;
    }

    const user = await prisma.user.create({
        data: {
            email: demoEmail,
            password: await bcrypt.hash(password, 10),
            name: 'Demo User',
            bio: 'This is a demo account with sample transactions'
        }
    });

    // Helper to generate dates relative to today
    const today = new Date();
    const getPastDateStr = (daysAgo) => {
        const d = new Date(today);
        d.setDate(today.getDate() - daysAgo);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    console.log('Seeding dynamically generated transactions...');
    
    // Generate a set of income and expenses for the last 6 months (approx 180 days)
    const transactions = [];

    // Monthly incomes (Salary and Freelance)
    for (let i = 0; i < 6; i++) {
        const salaryDaysAgo = i * 30 + (today.getDate() - 1); // around 1st of each month
        if (salaryDaysAgo < 180) {
            transactions.push({
                amount: 35000.00,
                type: 'income',
                category: 'Salary',
                note: `Salary for month -${i}`,
                date: getPastDateStr(salaryDaysAgo),
                userId: user.id
            });
        }

        const freelanceDaysAgo = i * 30 + 15; // around 15th of each month
        if (freelanceDaysAgo < 180) {
            transactions.push({
                amount: 8000.00,
                type: 'income',
                category: 'Freelance',
                note: `Web development milestone -${i}`,
                date: getPastDateStr(freelanceDaysAgo),
                userId: user.id
            });
        }
    }

    // Monthly fixed expenses
    for (let i = 0; i < 6; i++) {
        const rentDaysAgo = i * 30 + (today.getDate() - 2); // 2nd of each month
        if (rentDaysAgo < 180) {
            transactions.push({
                amount: 12000.00,
                type: 'expense',
                category: 'Housing',
                note: `Apartment Rent month -${i}`,
                date: getPastDateStr(rentDaysAgo),
                userId: user.id
            });
        }

        const utilDaysAgo = i * 30 + 5; // 5th of each month
        if (utilDaysAgo < 180) {
            transactions.push({
                amount: 3200.00,
                type: 'expense',
                category: 'Utilities',
                note: `Electricity & Internet bill month -${i}`,
                date: getPastDateStr(utilDaysAgo),
                userId: user.id
            });
        }
    }

    // Variable expenses (Food, Shopping, Entertainment, Transport, Healthcare)
    // We populate expenses across the last 180 days randomly
    const categories = [
        { category: 'Food & Dining', min: 150, max: 1200, note: 'Lunch / Dinner / Groceries' },
        { category: 'Shopping', min: 500, max: 5000, note: 'Clothing / Electronics' },
        { category: 'Transportation', min: 80, max: 600, note: 'Cab ride / Fuel' },
        { category: 'Entertainment', min: 200, max: 2500, note: 'Movie / Concert / Outing' },
        { category: 'Healthcare', min: 300, max: 1500, note: 'Medicines / Doctor consultation' }
    ];

    // Seed 60 variable expense transactions randomly distributed over 180 days
    for (let i = 0; i < 60; i++) {
        const daysAgo = Math.floor(Math.random() * 175); // distribute in last 175 days
        const catObj = categories[Math.floor(Math.random() * categories.length)];
        const amount = Math.floor(Math.random() * (catObj.max - catObj.min) + catObj.min);
        
        transactions.push({
            amount,
            type: 'expense',
            category: catObj.category,
            note: catObj.note,
            date: getPastDateStr(daysAgo),
            userId: user.id
        });
    }

    // Create all transactions in database
    for (const { userId, amount, ...input } of transactions) {
        await prisma.transaction.create({ data: { ...transactionData({ ...input, amount: String(amount), currency: 'INR' }), userId } });
    }
    console.log(`✅ Successfully seeded ${transactions.length} transactions!`);

    // 3. Seed category budgets
    console.log('Seeding category budgets...');
    const budgets = [
        { category: 'Food & Dining', limit: 12000.00 },
        { category: 'Shopping', limit: 8000.00 },
        { category: 'Transportation', limit: 3000.00 },
        { category: 'Entertainment', limit: 5000.00 },
        { category: 'Utilities', limit: 4000.00 }
    ];

    for (const b of budgets) {
        await prisma.budget.create({
            data: {
                category: b.category,
                limit: b.limit,
                userId: user.id
            }
        });
    }
    console.log(`✅ Successfully seeded ${budgets.length} budgets!`);

    // 4. Seed goals
    console.log('Seeding goals...');
    const deadline1 = new Date();
    deadline1.setMonth(today.getMonth() + 6);
    const deadline2 = new Date();
    deadline2.setMonth(today.getMonth() + 12);

    const formatDeadline = (d) => {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    };

    const goals = [
        {
            title: 'Emergency Fund',
            targetAmount: 50000.00,
            currentAmount: 25000.00,
            deadline: formatDeadline(deadline1),
            userId: user.id
        },
        {
            title: 'New Laptop',
            targetAmount: 90000.00,
            currentAmount: 40000.00,
            deadline: formatDeadline(deadline2),
            userId: user.id
        }
    ];

    for (const g of goals) {
        await prisma.goal.create({ data: g });
    }
    console.log(`✅ Successfully seeded ${goals.length} goals!`);

    // 5. Seed recurring transactions and subscriptions
    console.log('Seeding recurring transactions & subscriptions...');
    const nextMonth = new Date(today);
    nextMonth.setMonth(today.getMonth() + 1);
    const formatNextMonthDate = (day) => {
        const y = nextMonth.getFullYear();
        const m = String(nextMonth.getMonth() + 1).padStart(2, '0');
        const d = String(day).padStart(2, '0');
        return `${y}-${m}-${d}`;
    };

    const recurring = [
        {
            name: 'Netflix Subscription',
            amount: 649.00,
            type: 'expense',
            category: 'Entertainment',
            frequency: 'monthly',
            startDate: getPastDateStr(90),
            nextOccurrence: formatNextMonthDate(1),
            isActive: true,
            isSubscription: true,
            provider: 'Netflix',
            userId: user.id
        },
        {
            name: 'Spotify Premium',
            amount: 119.00,
            type: 'expense',
            category: 'Entertainment',
            frequency: 'monthly',
            startDate: getPastDateStr(60),
            nextOccurrence: formatNextMonthDate(15),
            isActive: true,
            isSubscription: true,
            provider: 'Spotify',
            userId: user.id
        },
        {
            name: 'Gym Membership',
            amount: 1500.00,
            type: 'expense',
            category: 'Healthcare',
            frequency: 'monthly',
            startDate: getPastDateStr(45),
            nextOccurrence: formatNextMonthDate(10),
            isActive: true,
            isSubscription: true,
            provider: 'Gold Gym',
            userId: user.id
        },
        {
            name: 'Monthly Office Rent',
            amount: 12000.00,
            type: 'expense',
            category: 'Housing',
            frequency: 'monthly',
            startDate: getPastDateStr(120),
            nextOccurrence: formatNextMonthDate(2),
            isActive: true,
            isSubscription: false,
            userId: user.id
        }
    ];

    for (const r of recurring) {
        await prisma.recurringTransaction.create({ data: r });
    }
    console.log(`✅ Successfully seeded ${recurring.length} recurring transactions!`);

    // 6. Seed notifications
    console.log('Seeding notifications...');
    const notifications = [
        {
            title: 'Budget Alert: Food & Dining',
            message: 'You have spent 85% of your monthly Food & Dining budget.',
            type: 'budget_warning',
            refId: 'budget-food-85',
            isRead: false,
            userId: user.id
        },
        {
            title: 'Goal Accomplished!',
            message: 'Congratulations! You reached 50% milestone on your Emergency Fund goal.',
            type: 'goal',
            refId: 'goal-emergency-50',
            isRead: true,
            userId: user.id
        }
    ];

    for (const n of notifications) {
        await prisma.notification.create({ data: n });
    }
    console.log(`✅ Successfully seeded ${notifications.length} notifications!`);
}

let config;
try {
    config = getDemoSeedConfig(process.env);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}

if (config) {
    const prisma = new PrismaClient({ datasources: { db: { url: config.url } } });
    try {
        await prisma.$transaction(tx => seedDemo(tx, config.password), { timeout: 30000 });
        console.log('Demo seed finished.');
    } catch {
        console.error('Demo seed failed. Check the disposable database schema and permissions.');
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}
