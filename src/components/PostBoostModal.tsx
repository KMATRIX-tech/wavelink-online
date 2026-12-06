import React from 'react';
import { Post } from '../types';

interface PostBoostModalProps {
  post: Post;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const PostBoostModal: React.FC<PostBoostModalProps> = () => null;
