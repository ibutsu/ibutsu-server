import { useCallback, useRef, useState } from 'react';

import {
  Button,
  Checkbox,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  TextInput,
} from '@patternfly/react-core';

// saveCallback({ name, show_on_home }) resolves to an error message string
// to keep the modal open, or to nothing on success.
const SaveBookmarkModal = ({ isOpen, saveCallback, closeCallback }) => {
  const [name, setName] = useState('');
  const [showOnHome, setShowOnHome] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Synchronous guard: a second Enter can arrive before `saving` re-renders
  const savingRef = useRef(false);

  const reset = useCallback(() => {
    setName('');
    setShowOnHome(true);
    setError('');
  }, []);

  const onSave = useCallback(async () => {
    if (savingRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('A bookmark name is required');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const saveError = await saveCallback({
        name: trimmed,
        show_on_home: showOnHome,
      });
      if (saveError) {
        setError(saveError);
        return;
      }
      reset();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [name, showOnHome, saveCallback, reset]);

  // Closing is blocked while saving so a pending save cannot close or write
  // its result into a later session of the modal.
  const onClose = useCallback(() => {
    if (savingRef.current) return;
    reset();
    closeCallback();
  }, [reset, closeCallback]);

  return (
    <Modal
      variant={ModalVariant.small}
      isOpen={isOpen}
      onClose={onClose}
      ouiaId="save-bookmark-modal"
    >
      <ModalHeader title="Save bookmark" />
      <ModalBody>
        <Form
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <FormGroup label="Name" fieldId="bookmark-name" isRequired>
            <TextInput
              type="text"
              id="bookmark-name"
              name="bookmark-name"
              value={name}
              onChange={(_, value) => {
                setName(value);
                setError('');
              }}
              validated={error ? 'error' : 'default'}
              isRequired
              isDisabled={saving}
              ouiaId="bookmark-name-input"
            />
            {error && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">{error}</HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
          <Checkbox
            id="bookmark-show-on-home"
            label="Show on Home"
            isChecked={showOnHome}
            onChange={(_, checked) => setShowOnHome(checked)}
            isDisabled={saving}
            ouiaId="bookmark-show-on-home"
          />
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="primary"
          onClick={onSave}
          isDisabled={saving}
          ouiaId="save-bookmark-save-button"
        >
          Save
        </Button>
        <Button
          variant="link"
          onClick={onClose}
          isDisabled={saving}
          ouiaId="save-bookmark-cancel-button"
        >
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default SaveBookmarkModal;
