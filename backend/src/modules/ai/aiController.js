import { handleRouteError } from '../../shared/errors/handler.js';
import * as aiService from './aiService.js';

export async function chatWithAI(req, res) {
    try {
        const { message } = req.body ?? {};
        const userId = req.user.userId;

        if (typeof message !== 'string' || message.length > 4096 || message.trim().length === 0) {
            return res.status(400).json({ error: 'Message must be a nonempty string of at most 4096 characters' });
        }

        const financialContext = await aiService.aggregateFinancialContext(userId);
        const aiResponse = await aiService.getFinancialAdvice(message, financialContext);

        res.json({
            success: true,
            message: aiResponse,
            context: {
                income: financialContext.currentMonth.income,
                expenses: financialContext.currentMonth.expenses,
                savings: financialContext.currentMonth.savings
            }
        });

    } catch (error) {
        return handleRouteError(res, error, 'AI advice');
    }
}
