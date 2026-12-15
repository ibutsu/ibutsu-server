import { use, useCallback, useEffect, useMemo, useState } from 'react';

import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Menu,
  MenuContent,
  MenuItem,
  MenuItemAction,
  MenuList,
  Switch,
} from '@patternfly/react-core';
import TrashIcon from '@patternfly/react-icons/dist/esm/icons/trash-icon';

import { HttpClient } from '../../utilities/http';
import { Settings } from '../../pages/settings';
import { filtersToAPIParams } from '../../utilities';
import { FilterContext } from '../contexts/filter-context';
import DeleteModal from '../modals/delete-modal';
import SaveBookmarkModal from './save-bookmark-modal';

const DUPLICATE_ERROR = 'A bookmark with this name already exists';

const sameFilters = (a, b) => {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((value, index) => value === sortedB[index]);
};

const BookmarkPanel = ({
  view,
  projectId,
  activeTab,
  onSelectHome,
  onSelectBookmark,
  onBookmarksChanged,
}) => {
  const { activeFilters } = use(FilterContext);
  const [bookmarks, setBookmarks] = useState([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [isSaveOpen, setIsSaveOpen] = useState(false);
  const [toDelete, setToDelete] = useState(null);

  const currentFilters = useMemo(
    () =>
      filtersToAPIParams(
        (activeFilters || []).filter((f) => f.field !== 'project_id'),
      ),
    [activeFilters],
  );

  useEffect(() => {
    let ignore = false;
    const fetchBookmarks = async () => {
      try {
        const response = await HttpClient.get(
          [Settings.serverUrl, 'run-bookmark'],
          { view_id: view.id, project_id: projectId, pageSize: 50 },
        );
        const data = await HttpClient.handleResponse(response);
        if (!ignore) setBookmarks(data.bookmarks || []);
      } catch (error) {
        console.error('Error fetching bookmarks:', error);
        if (!ignore) setBookmarks([]);
      }
    };
    if (view?.id && projectId) {
      fetchBookmarks();
    }
    return () => {
      ignore = true;
    };
  }, [view?.id, projectId, reloadKey]);

  const onChanged = useCallback(() => {
    setReloadKey((key) => key + 1);
    onBookmarksChanged?.();
  }, [onBookmarksChanged]);

  const onSave = useCallback(
    async ({ name, show_on_home }) => {
      try {
        const response = await HttpClient.post(
          [Settings.serverUrl, 'run-bookmark'],
          {
            view_id: view.id,
            project_id: projectId,
            name,
            filters: currentFilters,
            show_on_home,
          },
        );
        if (response.status === 409) {
          return DUPLICATE_ERROR;
        }
        await HttpClient.handleResponse(response);
      } catch (error) {
        console.error('Error saving bookmark:', error);
        return error.message || 'Error saving bookmark';
      }
      setIsSaveOpen(false);
      onChanged();
    },
    [view?.id, projectId, currentFilters, onChanged],
  );

  const onToggleHome = useCallback(
    async (bookmark, checked) => {
      try {
        const response = await HttpClient.put(
          [Settings.serverUrl, 'run-bookmark', bookmark.id],
          {},
          { show_on_home: checked },
        );
        await HttpClient.handleResponse(response);
        onChanged();
      } catch (error) {
        console.error('Error updating bookmark:', error);
      }
    },
    [onChanged],
  );

  const selectedId =
    activeTab === 'home'
      ? 'home'
      : activeTab === 'runs'
        ? bookmarks.find((b) => sameFilters(b.filters || [], currentFilters))
            ?.id
        : undefined;

  return (
    <Card ouiaId="bookmark-panel" isCompact>
      <CardHeader
        actions={{
          actions: (
            <Button
              variant="secondary"
              size="sm"
              isDisabled={currentFilters.length === 0}
              onClick={() => setIsSaveOpen(true)}
              ouiaId="bookmark-save-current"
            >
              Save current view
            </Button>
          ),
          hasNoOffset: true,
        }}
      >
        <CardTitle>Bookmarks</CardTitle>
      </CardHeader>
      <CardBody>
        <Menu
          selected={selectedId}
          onSelect={(_, itemId) => {
            if (itemId === 'home') {
              onSelectHome();
              return;
            }
            const bookmark = bookmarks.find((b) => b.id === itemId);
            if (bookmark) onSelectBookmark(bookmark);
          }}
          isPlain
          ouiaId="bookmark-menu"
        >
          <MenuContent>
            <MenuList>
              <MenuItem
                itemId="home"
                isSelected={selectedId === 'home'}
                data-ouia-component-id="bookmark-home"
              >
                Home
              </MenuItem>
              {bookmarks.map((bookmark) => (
                <MenuItem
                  key={bookmark.id}
                  itemId={bookmark.id}
                  isSelected={selectedId === bookmark.id}
                  data-ouia-component-id={`bookmark-${bookmark.id}`}
                  actions={
                    <>
                      <Switch
                        id={`bookmark-home-${bookmark.id}`}
                        aria-label={`Show ${bookmark.name} on Home`}
                        label="Home"
                        isChecked={!!bookmark.show_on_home}
                        onChange={(_, checked) =>
                          onToggleHome(bookmark, checked)
                        }
                        ouiaId={`bookmark-show-on-home-${bookmark.id}`}
                      />
                      <MenuItemAction
                        icon={<TrashIcon aria-hidden />}
                        actionId="delete"
                        onClick={() => setToDelete(bookmark)}
                        aria-label={`Delete bookmark ${bookmark.name}`}
                      />
                    </>
                  }
                >
                  {bookmark.name}
                </MenuItem>
              ))}
            </MenuList>
          </MenuContent>
        </Menu>
      </CardBody>
      <SaveBookmarkModal
        isOpen={isSaveOpen}
        saveCallback={onSave}
        closeCallback={() => setIsSaveOpen(false)}
      />
      <DeleteModal
        isOpen={!!toDelete}
        title="Delete bookmark"
        body={`Delete the bookmark "${toDelete?.name}"?`}
        toDeletePath={['run-bookmark']}
        toDeleteId={toDelete?.id}
        onDelete={onChanged}
        onClose={() => setToDelete(null)}
        ouiaId="delete-bookmark-modal"
      />
    </Card>
  );
};

export default BookmarkPanel;
