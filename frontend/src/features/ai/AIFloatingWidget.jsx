import { useState } from 'react';
import { FiMessageCircle } from 'react-icons/fi';
import { Dialog } from '../../components/ui/Elements';
import FinanceChatPanel from './FinanceChatPanel';
import { useFinanceChat } from './useFinanceChat';
import '../../styles/floatingWidget.css';

function AIFloatingWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const chat = useFinanceChat({
    onUnauthorized: () => window.location.replace('/login')
  });

  const close = () => {
    chat.cancelRequest();
    setIsOpen(false);
  };

  return (
    <>
      <button
        aria-label="Open MoneyMind Copilot" aria-haspopup="dialog"
        className={`floating-chat-button ${isOpen ? 'open' : ''}`}
        onClick={() => setIsOpen((prev) => !prev)}
        type="button"
      >
        <FiMessageCircle size={20} aria-hidden="true" />
      </button>

      {isOpen && (
        <Dialog label="MoneyMind Copilot" className="floating-chat-modal" onDismiss={close}>
          <FinanceChatPanel
            {...chat}
            onClose={close}
            onSendMessage={chat.sendMessage}
            onCancel={chat.cancelRequest}
            onClear={chat.clearConversation}
            subtitle="Ask about your financial records"
            title="MoneyMind Copilot"
            variant="floating"
          />
        </Dialog>
      )}
    </>
  );
}

export default AIFloatingWidget;
