import React from 'react';
import { Post } from '../types';

interface CreatorTipModalProps {
  post: Post;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const CreatorTipModal: React.FC<CreatorTipModalProps> = () => null;
