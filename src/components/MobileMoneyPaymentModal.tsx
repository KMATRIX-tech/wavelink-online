import React from 'react';

interface MobileMoneyPaymentModalProps {
  onClose: () => void;
  onSuccess?: () => void;
  initialPlan?: 'monthly' | 'harvest';
  initialTier?: 'weekly' | 'monthly' | 'annual';
}

export const MobileMoneyPaymentModal: React.FC<MobileMoneyPaymentModalProps> = () => null;
